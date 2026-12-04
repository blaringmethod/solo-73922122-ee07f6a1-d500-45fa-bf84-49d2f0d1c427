import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Layout, RectSet, Seat, StageLine } from '../types.ts';
import { round6 } from './geometry.ts';
import {
  CANVAS_PAD,
  CANVAS_VIEW_H,
  CANVAS_VIEW_W,
  computeViewFrame,
  dataToViewBox,
  dragOrigin,
  grabOffset,
  viewBoxToData,
  type ViewFrame,
} from './canvasView.ts';

const stage: StageLine = { x1: 0, x2: 100, lineY: 0 };
const seats: Seat[] = [
  { id: '1排1号', x: 15, y: 60 },
  { id: '3排4号', x: 61.6667, y: 110 },
];
const sets: RectSet[] = [
  { id: '景A-立柱', x: 38, y: 15, w: 6, h: 18 },
  { id: '景C-矮台', x: 70, y: 8, w: 12, h: 6 },
];

function sampleLayout(seatList: Seat[] = seats, setList: RectSet[] = sets): Layout {
  return { stage, seats: seatList, sets: setList };
}

/** 模拟组件里的拖动换算：给定冻结帧与一串「viewBox 指针位移」，返回每步原点 */
function simulateDrag(
  frame: ViewFrame,
  startPointerData: { x: number; y: number },
  origin0: { x: number; y: number },
  moves: { dvx: number; dvy: number }[],
): { x: number; y: number }[] {
  const grab = grabOffset(startPointerData, origin0);
  // 起点的 viewBox 坐标，之后按位移在 viewBox 空间移动（等价于真实指针移动）
  const startVb = dataToViewBox(frame, startPointerData.x, startPointerData.y);
  let vx = startVb.vx;
  let vy = startVb.vy;
  const out: { x: number; y: number }[] = [];
  for (const m of moves) {
    vx += m.dvx;
    vy += m.dvy;
    const p = viewBoxToData(frame, vx, vy);
    const o = dragOrigin(p, grab);
    out.push({ x: round6(o.x), y: round6(o.y) });
  }
  return out;
}

describe('computeViewFrame', () => {
  it('把全部内容（含外扩留白）框进 PAD 以内', () => {
    const f = computeViewFrame(sampleLayout());
    for (const s of seats) {
      const p = dataToViewBox(f, s.x, s.y);
      assert.ok(p.vx >= CANVAS_PAD - 1e-9 && p.vx <= CANVAS_VIEW_W - CANVAS_PAD + 1e-9);
      assert.ok(p.vy >= CANVAS_PAD - 1e-9 && p.vy <= CANVAS_VIEW_H - CANVAS_PAD + 1e-9);
    }
    for (const r of sets) {
      for (const [x, y] of [
        [r.x, r.y],
        [r.x + r.w, r.y + r.h],
      ]) {
        const p = dataToViewBox(f, x, y);
        assert.ok(p.vx >= CANVAS_PAD - 1e-9 && p.vx <= CANVAS_VIEW_W - CANVAS_PAD + 1e-9);
        assert.ok(p.vy >= CANVAS_PAD - 1e-9 && p.vy <= CANVAS_VIEW_H - CANVAS_PAD + 1e-9);
      }
    }
    // 采样布局纵向更紧：scale 由高度约束
    assert.ok(Math.abs(f.scale - 540 / 130) < 1e-9);
    assert.equal(f.flip, false);
  });

  it('座位在走位线 y 较小一侧时标记 flip', () => {
    const upper: Seat[] = [{ id: 'U1', x: 50, y: -100 }];
    const f = computeViewFrame(sampleLayout(upper, [{ id: 'R', x: 40, y: -60, w: 20, h: 10 }]));
    assert.equal(f.flip, true);
    // 走位线（y=0）应画在下方，座位（y=-100）画在上方
    const line = dataToViewBox(f, 50, 0);
    const seat = dataToViewBox(f, 50, -100);
    assert.ok(seat.vy < line.vy);
  });

  it('空布局也能给出合法帧', () => {
    const f = computeViewFrame({ stage, seats: [], sets: [] });
    assert.ok(Number.isFinite(f.scale) && f.scale > 0);
  });
});

describe('dataToViewBox / viewBoxToData 互逆', () => {
  it('非翻转帧任意坐标往返一致', () => {
    const f = computeViewFrame(sampleLayout());
    for (const [x, y] of [
      [0, 0],
      [50, 100],
      [-30, 200],
      [150, -50],
    ]) {
      const vb = dataToViewBox(f, x, y);
      const back = viewBoxToData(f, vb.vx, vb.vy);
      assert.ok(Math.abs(back.x - x) < 1e-9, `x ${x} -> ${back.x}`);
      assert.ok(Math.abs(back.y - y) < 1e-9, `y ${y} -> ${back.y}`);
    }
  });

  it('翻转帧同样严格互逆', () => {
    const f = computeViewFrame(
      sampleLayout([{ id: 'U1', x: 50, y: -100 }], [{ id: 'R', x: 40, y: -60, w: 20, h: 10 }]),
    );
    for (const [x, y] of [
      [0, 0],
      [50, -100],
      [-30, -200],
      [150, 50],
    ]) {
      const vb = dataToViewBox(f, x, y);
      const back = viewBoxToData(f, vb.vx, vb.vy);
      assert.ok(Math.abs(back.x - x) < 1e-9);
      assert.ok(Math.abs(back.y - y) < 1e-9);
    }
  });
});

describe('拖动数学（冻结帧）', () => {
  const f = computeViewFrame(sampleLayout());
  const origin0 = { x: 38, y: 15 }; // 景A 原点
  // 指针按在矩形中心（数据点）
  const press = { x: 38 + 6 / 2, y: 15 + 18 / 2 };

  it('纯竖直移动：布景 x 严格不变，只改 y（非翻转侧）', () => {
    // 每步向下 100/12 个 viewBox 单位，共 12 步
    const vertical = Array.from({ length: 12 }, () => ({ dvx: 0, dvy: 100 / 12 }));
    const path = simulateDrag(f, press, origin0, vertical);
    for (const o of path) assert.equal(o.x, 38, `纯竖拖 x 漂移到 ${o.x}`);
    // 屏幕向下（vy 增大）在非翻转帧对应数据 y 减小
    assert.ok(path[path.length - 1].y < origin0.y);
    // 被按的中心点始终贴指针：新原点 + 抓取偏移 == 当前指针数据点
    const grab = grabOffset(press, origin0);
    const startVb = dataToViewBox(f, press.x, press.y);
    const lastVb = { vx: startVb.vx, vy: startVb.vy + 100 };
    const lastPointer = viewBoxToData(f, lastVb.vx, lastVb.vy);
    const lastOrigin = path[path.length - 1];
    assert.ok(Math.abs(lastOrigin.x + grab.dx - lastPointer.x) < 1e-6);
    assert.ok(Math.abs(lastOrigin.y + grab.dy - lastPointer.y) < 1e-6);
  });

  it('纯水平移动：布景 y 严格不变，只改 x', () => {
    const horizontal = Array.from({ length: 10 }, () => ({ dvx: 8, dvy: 0 }));
    const path = simulateDrag(f, press, origin0, horizontal);
    for (const o of path) assert.equal(o.y, 15, `纯横拖 y 漂移到 ${o.y}`);
    assert.ok(path[path.length - 1].x > origin0.x);
  });

  it('翻转侧（座位在走位线另一侧）纯竖直移动同样只改 y 且方向正确', () => {
    const ff = computeViewFrame(
      sampleLayout([{ id: 'U1', x: 50, y: -100 }], [{ id: 'A', x: 38, y: -33, w: 6, h: 18 }]),
    );
    const o0 = { x: 38, y: -33 };
    const p0 = { x: 41, y: -24 }; // 矩形中心
    const path = simulateDrag(ff, p0, o0, Array.from({ length: 10 }, () => ({ dvx: 0, dvy: 10 })));
    for (const o of path) assert.equal(o.x, 38);
    // flip 帧：vy 增大（屏幕向下）对应数据 y 增大
    assert.ok(path[path.length - 1].y > o0.y);
  });

  it('拖出原始包围盒后帧保持冻结，坐标仍连续跟随（不被夹紧、不反馈漂移）', () => {
    // 手势期间即使布局坐标早已超出拟合包围盒，传入的仍是同一帧
    const frozen = f;
    const path = simulateDrag(frozen, press, origin0, [
      { dvx: 0, dvy: 400 }, // 大幅向下，远超原画面
      { dvx: 0, dvy: 400 },
      { dvx: 300, dvy: 0 },
    ]);
    assert.equal(path[0].x, 38);
    assert.equal(path[1].x, 38); // 竖直阶段 x 始终不动
    assert.notEqual(path[2].x, path[1].x); // 水平阶段 x 改变
    assert.equal(path[2].y, path[1].y); // 水平阶段 y 严格不动
    assert.ok(Number.isFinite(path[2].x) && Number.isFinite(path[2].y));
  });
});
