import { useMemo, useRef, useState } from 'react';
import type { AppState } from '../state.ts';
import type { RectSet } from '../types.ts';
import { round6 } from '../lib/geometry.ts';

interface Props {
  state: AppState;
  dispatch: React.Dispatch<import('../state').Action>;
  liveIntervals: { from: number; to: number }[];
}

const VB_W = 1000;
const VB_H = 620;
const PAD = 40;

/** 俯视图：走位线在底部，座位在上方（数据侧在下方时自动翻转显示） */
export function StageCanvas({ state, dispatch, liveIntervals }: Props) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const dragOffset = useRef<{ dx: number; dy: number } | null>(null);

  const { stage, seats, sets } = state.layout;
  const flip = seats.some((s) => s.y < stage.lineY);

  const projection = useMemo(() => {
    const xs = [stage.x1, stage.x2, ...seats.map((s) => s.x), ...sets.flatMap((r) => [r.x, r.x + r.w])];
    const ys = [stage.lineY, ...seats.map((s) => s.y), ...sets.flatMap((r) => [r.y, r.y + r.h])];
    const minX = Math.min(...xs) - 10;
    const maxX = Math.max(...xs) + 10;
    const minY = Math.min(...ys) - 10;
    const maxY = Math.max(...ys) + 10;
    const spanX = Math.max(maxX - minX, 1);
    const spanY = Math.max(maxY - minY, 1);
    const scale = Math.min((VB_W - PAD * 2) / spanX, (VB_H - PAD * 2) / spanY);
    const toPx = (x: number, y: number) => ({
      px: PAD + (x - minX) * scale,
      py: flip ? PAD + (y - minY) * scale : VB_H - PAD - (y - minY) * scale,
    });
    return { toPx, minX, minY, scale };
  }, [stage, seats, sets, flip]);

  const toData = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * VB_W;
    const py = ((clientY - rect.top) / rect.height) * VB_H;
    const x = (px - PAD) / projection.scale + projection.minX;
    const yRaw = (py - PAD) / projection.scale + projection.minY;
    const y = flip ? yRaw : projection.minY + (VB_H - PAD * 2) / projection.scale - (yRaw - projection.minY);
    return { x, y };
  };

  const onPointerDownRect = (ev: React.PointerEvent, r: RectSet) => {
    ev.stopPropagation();
    (ev.target as Element).setPointerCapture?.(ev.pointerId);
    const p = toData(ev.clientX, ev.clientY);
    if (!p) return;
    dragOffset.current = { dx: p.x - r.x, dy: p.y - r.y };
    setDragId(r.id);
  };

  const onPointerMove = (ev: React.PointerEvent) => {
    if (!dragId || !dragOffset.current) return;
    const p = toData(ev.clientX, ev.clientY);
    if (!p) return;
    const target = sets.find((r) => r.id === dragId);
    if (!target) return;
    dispatch({
      type: 'updateSet',
      setId: dragId,
      patch: {
        x: round6(Math.max(projection.minX, p.x - dragOffset.current.dx)),
        y: round6(Math.max(projection.minY, p.y - dragOffset.current.dy)),
      },
    });
  };

  const onPointerUp = () => {
    setDragId(null);
    dragOffset.current = null;
  };

  const lineA = projection.toPx(stage.x1, stage.lineY);
  const lineB = projection.toPx(stage.x2, stage.lineY);
  const selected = seats.find((s) => s.id === state.selectedSeatId) ?? null;
  const selectedPx = selected ? projection.toPx(selected.x, selected.y) : null;

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${VB_W} ${VB_H}`}
      className="stage-canvas"
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerUp}
    >
      {/* 走位线 */}
      <line
        x1={lineA.px}
        y1={lineA.py}
        x2={lineB.px}
        y2={lineB.py}
        className="stage-line"
      />
      <text x={lineA.px} y={lineA.py + (flip ? -12 : 22)} className="axis-label">
        走位线 y={stage.lineY}（x {stage.x1}~{stage.x2}）
      </text>

      {/* 选座的被遮区间（即时当前版） */}
      {selectedPx &&
        liveIntervals.map((iv, i) => {
          const a = projection.toPx(iv.from, stage.lineY);
          const b = projection.toPx(iv.to, stage.lineY);
          return (
            <g key={i}>
              <line x1={a.px} y1={lineA.py} x2={b.px} y2={lineA.py} className="blocked-mark" />
              {/* 视线扇形边界 */}
              <line x1={selectedPx.px} y1={selectedPx.py} x2={a.px} y2={a.py} className="sight-ray" />
              <line x1={selectedPx.px} y1={selectedPx.py} x2={b.px} y2={b.py} className="sight-ray" />
            </g>
          );
        })}

      {/* 布景 */}
      {sets.map((r) => {
        const p0 = projection.toPx(r.x, r.y);
        const p1 = projection.toPx(r.x + r.w, r.y + r.h);
        const x = Math.min(p0.px, p1.px);
        const y = Math.min(p0.py, p1.py);
        const w = Math.abs(p1.px - p0.px);
        const h = Math.abs(p1.py - p0.py);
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
        const p = projection.toPx(s.x, s.y);
        const isSel = s.id === state.selectedSeatId;
        return (
          <g
            key={s.id}
            className={`seat-dot ${isSel ? 'selected' : ''}`}
            onClick={() => dispatch({ type: 'selectSeat', seatId: isSel ? null : s.id })}
          >
            <circle cx={p.px} cy={p.py} r={isSel ? 8 : 6} />
            <text x={p.px + 10} y={p.py + 4}>
              {s.id}
            </text>
            <title>{`${s.id} (${s.x}, ${s.y})`}</title>
          </g>
        );
      })}
    </svg>
  );
}
