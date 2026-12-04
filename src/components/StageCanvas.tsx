import { useMemo, useRef, useState } from 'react';
import type { AppState } from '../state.ts';
import type { RectSet } from '../types.ts';
import { round6 } from '../lib/geometry.ts';
import {
  CANVAS_VIEW_H,
  CANVAS_VIEW_W,
  clientToData,
  computeViewFrame,
  dataToViewBox,
  dragOrigin,
  grabOffset,
  type ViewFrame,
} from '../lib/canvasView.ts';

interface Props {
  state: AppState;
  dispatch: React.Dispatch<import('../state').Action>;
  liveIntervals: { from: number; to: number }[];
}

/** 一次拖动手势的会话状态；frame 在按下瞬间冻结，整个手势不变 */
interface DragSession {
  id: string;
  pointerId: number;
  frame: ViewFrame;
  /** 按下点相对布景原点（r.x, r.y）的数据坐标偏移 */
  grabDx: number;
  grabDy: number;
  /** 手势中是否真的产生过位移（用于抑制松手后的合成 click） */
  moved: boolean;
}

/**
 * 俯视图：走位线在底部，座位在上方（数据侧在下方时自动翻转显示）。
 *
 * 拖动正确性要点：
 * 1. 拖动期间使用按下时冻结的 ViewFrame 做所有换算与渲染，布局包围盒随
 *    被拖布景变化也不会改变视图，杜绝「竖拖却横滑」的坐标系反馈漂移；
 * 2. 抓取偏移在数据坐标中保存，新原点 = 指针数据点 - 偏移，被按的布景点
 *    始终贴着指针，纯横拖只改 x、纯竖拖只改 y（窄窗口/翻转侧同理）；
 * 3. 指针捕获在 <svg> 上，拖出画布甚至窗口仍能收到 move/up；
 * 4. pointerup 以松手坐标做最后落位，随后清除冻结帧 -> 按落位后的布局
 *    重新拟合，整个布局自动框进画面（坐标本身不被视图拟合改写）；
 * 5. pointercancel 不回滚、不补算，保留最后已落位坐标并结束手势，
 *    必须重新按下才能再拖。
 */
export function StageCanvas({ state, dispatch, liveIntervals }: Props) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const sessionRef = useRef<DragSession | null>(null);
  /** 刚结束的拖动是否发生过位移：供 click 捕获阶段抑制误选座位 */
  const suppressClickRef = useRef(false);

  const { stage, seats, sets } = state.layout;
  const selected = seats.find((s) => s.id === state.selectedSeatId) ?? null;

  // 非拖动状态下，视图始终按当前布局整体拟合（录入/CSV/刷新恢复后同样框全）
  const fitFrame = useMemo(() => computeViewFrame(state.layout), [state.layout]);

  // 拖动渲染/换算一律走冻结帧；其余情况走实时拟合帧
  const session = sessionRef.current;
  const frame: ViewFrame =
    dragId !== null && session && session.id === dragId ? session.frame : fitFrame;

  const toPx = (x: number, y: number) => dataToViewBox(frame, x, y);

  const releasePointerCapture = (pointerId: number) => {
    const svg = svgRef.current;
    try {
      if (svg && svg.hasPointerCapture?.(pointerId)) svg.releasePointerCapture(pointerId);
    } catch {
      // 手势已被浏览器取消时捕获可能已自动释放，忽略即可
    }
  };

  /** 结束本次拖动：清会话与捕获；坐标以最后一次 dispatch 的落位为准 */
  const endDrag = () => {
    const s = sessionRef.current;
    if (s) releasePointerCapture(s.pointerId);
    if (s?.moved) suppressClickRef.current = true;
    sessionRef.current = null;
    setDragId(null);
  };

  const onPointerDownRect = (ev: React.PointerEvent<Element>, r: RectSet) => {
    // 鼠标仅响应主键；触摸/笔的 button 通常为 0
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    ev.stopPropagation();

    const svg = svgRef.current;
    if (!svg) return;
    // 按下时画布显示的就是 fitFrame（此时 dragId 为 null），用它冻结会话帧
    const p = clientToData(svg, fitFrame, ev.clientX, ev.clientY);
    const grab = grabOffset(p, { x: r.x, y: r.y });

    // 捕获到 svg：指针移出布景/画布后事件仍回到画布处理
    try {
      svg.setPointerCapture(ev.pointerId);
    } catch {
      // 极少数环境（如合成事件）无活动指针，捕获失败不影响基础拖动
    }

    suppressClickRef.current = false;
    sessionRef.current = {
      id: r.id,
      pointerId: ev.pointerId,
      frame: fitFrame,
      grabDx: grab.dx,
      grabDy: grab.dy,
      moved: false,
    };
    setDragId(r.id);
  };

  /** 用指定指针位置（客户端坐标）按冻结帧计算并 dispatch 新坐标 */
  const updateDragFromPointer = (clientX: number, clientY: number): boolean => {
    const s = sessionRef.current;
    const svg = svgRef.current;
    if (!s || !svg) return false;
    const p = clientToData(svg, s.frame, clientX, clientY);
    const target = sets.find((r) => r.id === s.id);
    if (!target) {
      endDrag();
      return false;
    }
    const origin = dragOrigin(p, { dx: s.grabDx, dy: s.grabDy });
    const x = round6(origin.x);
    const y = round6(origin.y);
    // 坐标未变（如纯轴移动的另一轴、事件重复）就不产生新版本，避免无谓重算
    if (x === target.x && y === target.y) return s.moved;
    s.moved = true;
    dispatch({ type: 'updateSet', setId: s.id, patch: { x, y } });
    return true;
  };

  const onPointerMove = (ev: React.PointerEvent<SVGSVGElement>) => {
    const s = sessionRef.current;
    if (!s || ev.pointerId !== s.pointerId) return;
    updateDragFromPointer(ev.clientX, ev.clientY);
  };

  const onPointerUp = (ev: React.PointerEvent<SVGSVGElement>) => {
    const s = sessionRef.current;
    if (!s || ev.pointerId !== s.pointerId) return;
    // 以松手坐标做最后一次落位，保证布景与指针释放点重合
    updateDragFromPointer(ev.clientX, ev.clientY);
    endDrag();
  };

  const onPointerCancel = (ev: React.PointerEvent<SVGSVGElement>) => {
    const s = sessionRef.current;
    if (!s || ev.pointerId !== s.pointerId) return;
    // 浏览器取消手势（系统接管触摸/手势等）：保留最后显示的落位坐标，
    // 不做任何回滚或按取消点补算；结束后必须重新按下才能再拖
    endDrag();
  };

  /** 拖动结束后的 click 可能落在座位上，捕获阶段拦截，避免误选座位 */
  const onClickCapture = (ev: React.MouseEvent<SVGSVGElement>) => {
    if (suppressClickRef.current) {
      ev.stopPropagation();
      ev.preventDefault();
      suppressClickRef.current = false;
    }
  };

  const lineA = toPx(stage.x1, stage.lineY);
  const lineB = toPx(stage.x2, stage.lineY);
  const selectedPx = selected ? toPx(selected.x, selected.y) : null;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${CANVAS_VIEW_W} ${CANVAS_VIEW_H}`}
      className="stage-canvas"
      onPointerDown={() => {
        // 任何新的按下（如点座位）都使上一手势的 click 抑制标记失效
        suppressClickRef.current = false;
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClickCapture={onClickCapture}
      onDragStart={(e) => e.preventDefault()}
      role="img"
      aria-label="舞台、走位线、座位与布景俯视画布；可拖拽矩形布景"
    >
      {/* 走位线 */}
      <line x1={lineA.vx} y1={lineA.vy} x2={lineB.vx} y2={lineB.vy} className="stage-line" />
      <text x={lineA.vx} y={lineA.vy + (frame.flip ? -12 : 22)} className="axis-label">
        走位线 y={stage.lineY}（x {stage.x1}~{stage.x2}）
      </text>

      {/* 选座的被遮区间（即时当前版；随布景落位坐标实时重算） */}
      {selectedPx &&
        liveIntervals.map((iv, i) => {
          const a = toPx(iv.from, stage.lineY);
          const b = toPx(iv.to, stage.lineY);
          return (
            <g key={i}>
              <line x1={a.vx} y1={lineA.vy} x2={b.vx} y2={lineA.vy} className="blocked-mark" />
              {/* 视线扇形边界 */}
              <line
                x1={selectedPx.vx}
                y1={selectedPx.vy}
                x2={a.vx}
                y2={a.vy}
                className="sight-ray"
              />
              <line
                x1={selectedPx.vx}
                y1={selectedPx.vy}
                x2={b.vx}
                y2={b.vy}
                className="sight-ray"
              />
            </g>
          );
        })}

      {/* 布景 */}
      {sets.map((r) => {
        const p0 = toPx(r.x, r.y);
        const p1 = toPx(r.x + r.w, r.y + r.h);
        const x = Math.min(p0.vx, p1.vx);
        const y = Math.min(p0.vy, p1.vy);
        const w = Math.abs(p1.vx - p0.vx);
        const h = Math.abs(p1.vy - p0.vy);
        return (
          <g key={r.id} className={dragId === r.id ? 'set-rect dragging' : 'set-rect'}>
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              onPointerDown={(ev) => onPointerDownRect(ev, r)}
            />
            <text x={x + 4} y={y + 16} onPointerDown={(ev) => onPointerDownRect(ev, r)}>
              {r.id}
            </text>
          </g>
        );
      })}

      {/* 座位 */}
      {seats.map((s) => {
        const p = toPx(s.x, s.y);
        const isSel = s.id === state.selectedSeatId;
        return (
          <g
            key={s.id}
            className={`seat-dot ${isSel ? 'selected' : ''}`}
            onClick={() => dispatch({ type: 'selectSeat', seatId: isSel ? null : s.id })}
          >
            <circle cx={p.vx} cy={p.vy} r={isSel ? 8 : 6} />
            <text x={p.vx + 10} y={p.vy + 4}>
              {s.id}
            </text>
            <title>{`${s.id} (${s.x}, ${s.y})`}</title>
          </g>
        );
      })}
    </svg>
  );
}
