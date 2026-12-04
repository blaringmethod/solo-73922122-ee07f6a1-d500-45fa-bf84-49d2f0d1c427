import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Layout, RectSet, Seat, StageLine } from '../types.ts';
import {
  blockedIntervalsForSeat,
  computeBatch,
  mergeIntervals,
  projectRect,
  sameIntervals,
  validateLayout,
} from './geometry.ts';

const stage: StageLine = { x1: 0, x2: 100, lineY: 0 };
const seat: Seat = { id: 'A1', x: 50, y: 100 };

function rect(over: Partial<RectSet>): RectSet {
  return { id: 'R', x: 40, y: 50, w: 20, h: 10, ...over };
}

function layout(sets: RectSet[], seats: Seat[] = [seat]): Layout {
  return { stage, sets, seats };
}

function closeTo(actual: number, expected: number, tol = 0.1): void {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `expected ${actual} to be close to ${expected} (tol ${tol})`,
  );
}

describe('mergeIntervals', () => {
  it('合并重叠区间', () => {
    assert.deepStrictEqual(
      mergeIntervals([
        { from: 1, to: 3 },
        { from: 2, to: 5 },
      ]),
      [{ from: 1, to: 5 }],
    );
  });

  it('首尾相接（碰边）也要合并', () => {
    assert.deepStrictEqual(
      mergeIntervals([
        { from: 1, to: 3 },
        { from: 3, to: 5 },
      ]),
      [{ from: 1, to: 5 }],
    );
  });

  it('保留不相交区间', () => {
    assert.deepStrictEqual(
      mergeIntervals([
        { from: 1, to: 2 },
        { from: 4, to: 5 },
      ]),
      [
        { from: 1, to: 2 },
        { from: 4, to: 5 },
      ],
    );
  });

  it('乱序输入也能正确合并', () => {
    assert.deepStrictEqual(
      mergeIntervals([
        { from: 6, to: 8 },
        { from: 1, to: 4 },
        { from: 3, to: 7 },
      ]),
      [{ from: 1, to: 8 }],
    );
  });
});

describe('projectRect', () => {
  it('居中布景投影为对称区间，且矩形越靠近座位投影越宽（近大远小）', () => {
    const nearSeat = projectRect(seat, rect({ y: 80, h: 10 }), stage)!; // 离座位近
    const nearStage = projectRect(seat, rect({ y: 10, h: 10 }), stage)!; // 离走位线近
    closeTo(nearSeat.from, 0);
    closeTo(nearSeat.to, 100);
    closeTo(nearStage.from, 37.5);
    closeTo(nearStage.to, 62.5);
    assert.ok(nearSeat.to - nearSeat.from > nearStage.to - nearStage.from);
  });

  it('布景不在座位与走位线之间时无遮挡', () => {
    assert.strictEqual(projectRect(seat, rect({ y: -20, h: 5 }), stage), null); // 走位线另一侧
    assert.strictEqual(projectRect(seat, rect({ y: 110, h: 5 }), stage), null); // 座位身后
  });

  it('布景边贴住走位线仍算遮挡（碰边语义）', () => {
    const iv = projectRect(seat, rect({ y: -10, h: 10 }), stage); // 上边 y=0 贴线
    assert.notStrictEqual(iv, null);
    closeTo(iv!.from, 40);
    closeTo(iv!.to, 60);
  });

  it('布景跨过走位线时只取条带内部分', () => {
    const iv = projectRect(seat, rect({ y: -5, h: 10 }), stage)!;
    closeTo(iv.from, 39.47, 0.01);
    closeTo(iv.to, 60.53, 0.01);
  });

  it('投影超出走位线范围时被裁剪', () => {
    const wide = projectRect(seat, rect({ x: -200, w: 500, y: 1, h: 1 }), stage)!;
    assert.strictEqual(wide.from, 0);
    assert.strictEqual(wide.to, 100);
  });

  it('座位在走位线上方一侧（反向）同样成立', () => {
    const upperSeat: Seat = { id: 'B1', x: 50, y: -100 };
    const iv = projectRect(upperSeat, rect({ y: -60, h: 10 }), stage)!;
    closeTo(iv.from, 25);
    closeTo(iv.to, 75);
  });
});

describe('blockedIntervalsForSeat', () => {
  it('两个重叠布景的遮挡区间合并为一段', () => {
    const sets = [
      rect({ id: 'R1', x: 30, y: 40, w: 15, h: 10 }),
      rect({ id: 'R2', x: 42, y: 40, w: 15, h: 10 }),
    ];
    assert.strictEqual(blockedIntervalsForSeat(layout(sets), 'A1').length, 1);
  });

  it('撤掉布景后遮挡区间相应缩短/消失', () => {
    const r1 = rect({ id: 'R1', x: 30, y: 40, w: 15, h: 10 });
    const r2 = rect({ id: 'R2', x: 70, y: 40, w: 15, h: 10 });
    const before = blockedIntervalsForSeat(layout([r1, r2]), 'A1');
    assert.strictEqual(before.length, 2);
    const after = blockedIntervalsForSeat(layout([r1]), 'A1');
    assert.strictEqual(after.length, 1);
    assert.strictEqual(after[0].from, before[0].from);
    assert.deepStrictEqual(blockedIntervalsForSeat(layout([]), 'A1'), []);
  });

  it('更换布景但最终区间相同时结论一致（确认可保留）', () => {
    const a = blockedIntervalsForSeat(layout([rect({ id: 'A' })]), 'A1');
    const moved = blockedIntervalsForSeat(
      layout([rect({ id: 'B', x: 40.0000001, y: 50.0000001 })]),
      'A1',
    );
    assert.strictEqual(sameIntervals(a, moved), true);
  });
});

describe('validateLayout', () => {
  it('座位分处走位线两侧时报错', () => {
    const bad: Layout = {
      stage,
      seats: [
        { id: 'A', x: 0, y: 10 },
        { id: 'B', x: 0, y: -10 },
      ],
      sets: [],
    };
    const result = validateLayout(bad);
    assert.strictEqual(result.ok, false);
    assert.ok(result.errors.join().includes('同一侧'));
  });

  it('超过布景/座位上限时报错', () => {
    const manySets = Array.from({ length: 81 }, (_, i) => rect({ id: `R${i}` }));
    assert.ok(validateLayout(layout(manySets)).errors.join().includes('布景最多 80'));
    const manySeats = Array.from({ length: 2001 }, (_, i) => ({ id: `S${i}`, x: 0, y: 10 + i }));
    assert.ok(
      validateLayout({ stage, sets: [], seats: manySeats }).errors.join().includes('座位最多 2000'),
    );
  });

  it('合法布局通过校验', () => {
    assert.strictEqual(validateLayout(layout([rect({})])).ok, true);
  });
});

describe('computeBatch', () => {
  it('按座位顺序返回结果', () => {
    const seats: Seat[] = [
      { id: 'A', x: 20, y: 100 },
      { id: 'B', x: 80, y: 100 },
    ];
    const res = computeBatch(layout([rect({})], seats), ['A', 'B']);
    assert.deepStrictEqual(
      res.map((r) => r.seatId),
      ['A', 'B'],
    );
    assert.ok(res[0].intervals.length > 0);
  });
});
