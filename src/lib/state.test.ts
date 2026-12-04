import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deriveSeatView, reducer } from '../state.ts';
import type { AppState } from '../state.ts';
import type { Layout, RectSet } from '../types.ts';
import { blockedIntervalsForSeat } from './geometry.ts';

const stage = { x1: 0, x2: 100, lineY: 0 };
const seat = { id: 'A1', x: 50, y: 100 };
const setA: RectSet = { id: 'A', x: 40, y: 50, w: 20, h: 10 };
const setB: RectSet = { id: 'B', x: 70, y: 50, w: 10, h: 10 };

function init(layout: Layout): AppState {
  return {
    layout,
    version: 0,
    calcVersion: null,
    calc: {},
    confirmations: {},
    selectedSeatId: null,
    batchProgress: null,
  };
}

/** 模拟 Worker 整轮核算：把当前版本每席结果写回 reducer */
function runBatch(state: AppState): AppState {
  const results = state.layout.seats.map((s) => ({
    seatId: s.id,
    intervals: blockedIntervalsForSeat(state.layout, s.id),
  }));
  let next = reducer(state, { type: 'batchResult', version: state.version, results });
  next = reducer(next, { type: 'batchDone', version: state.version });
  return next;
}

describe('确认与复核状态流', () => {
  it('改布景后旧结论失效，重新核算前列为待算且不显示旧区间', () => {
    let s = runBatch(init({ stage, seats: [seat], sets: [setA] }));
    const firstIntervals = blockedIntervalsForSeat({ stage, seats: [seat], sets: [setA] }, 'A1');
    s = reducer(s, { type: 'confirmSeat', seatId: 'A1', intervals: firstIntervals, at: 1000 });
    assert.strictEqual(deriveSeatView(s)[0].status, 'confirmed');

    // 移动布景 -> 版本推进，缓存清空
    s = reducer(s, { type: 'updateSet', setId: 'A', patch: { x: 20 } });
    const stale = deriveSeatView(s)[0];
    assert.strictEqual(stale.status, 'computing');
    assert.strictEqual(stale.current, null, '待算座位不得显示旧区间');

    // 旧版本回包必须被丢弃
    const stalePacket = reducer(s, {
      type: 'batchResult',
      version: s.version - 1,
      results: [{ seatId: 'A1', intervals: firstIntervals }],
    });
    assert.strictEqual(deriveSeatView(stalePacket)[0].status, 'computing');

    // 新版本核算完成 -> 区间变了，进入待复核
    s = runBatch(s);
    const after = deriveSeatView(s)[0];
    assert.strictEqual(after.status, 'recheck');
    assert.ok(after.confirmedSignature);
    assert.ok(!blockedIntervalsForSeat(s.layout, 'A1').every((iv, i) => {
      const old = after.confirmedSignature![i];
      return old && Math.abs(old.from - iv.from) < 1e-9 && Math.abs(old.to - iv.to) < 1e-9;
    }));
  });

  it('换了挡视线的布景但区间相同时保留确认', () => {
    let s = runBatch(init({ stage, seats: [seat], sets: [setA] }));
    const intervals = blockedIntervalsForSeat({ stage, seats: [seat], sets: [setA] }, 'A1');
    s = reducer(s, { type: 'confirmSeat', seatId: 'A1', intervals, at: 1000 });

    // 撤掉 A，换成投影结果相同的另一布景（同几何参数、不同 id）
    s = reducer(s, { type: 'removeSet', setId: 'A' });
    s = reducer(s, { type: 'addSet', set: { ...setA, id: 'A2' } });
    s = runBatch(s);
    assert.strictEqual(deriveSeatView(s)[0].status, 'confirmed');
  });

  it('撤掉全部布景后区间变为空，需重新确认；确认后为已确认', () => {
    let s = runBatch(init({ stage, seats: [seat], sets: [setA, setB] }));
    const intervals = blockedIntervalsForSeat({ stage, seats: [seat], sets: [setA, setB] }, 'A1');
    s = reducer(s, { type: 'confirmSeat', seatId: 'A1', intervals, at: 1000 });

    s = reducer(s, { type: 'removeSet', setId: 'A' });
    s = reducer(s, { type: 'removeSet', setId: 'B' });
    s = runBatch(s);
    assert.strictEqual(deriveSeatView(s)[0].status, 'recheck');
    assert.deepStrictEqual(deriveSeatView(s)[0].current, []);

    s = reducer(s, { type: 'confirmSeat', seatId: 'A1', intervals: [], at: 2000 });
    assert.strictEqual(deriveSeatView(s)[0].status, 'confirmed');
  });

  it('从未确认的座位核算后为待确认，而非待复核', () => {
    const s = runBatch(init({ stage, seats: [seat], sets: [setA] }));
    assert.strictEqual(deriveSeatView(s)[0].status, 'pending');
  });

  it('核算中再次改景：只有最终版本结果生效，名单按最终区间判定', () => {
    let s = runBatch(init({ stage, seats: [seat], sets: [setA] }));
    const intervals = blockedIntervalsForSeat({ stage, seats: [seat], sets: [setA] }, 'A1');
    s = reducer(s, { type: 'confirmSeat', seatId: 'A1', intervals, at: 1000 });

    // 第一次改景，收到一半旧包前又改第二次（x=60 的投影仍落在走位线范围内）
    s = reducer(s, { type: 'updateSet', setId: 'A', patch: { x: 10 } });
    const v1 = s.version;
    s = reducer(s, { type: 'updateSet', setId: 'A', patch: { x: 60 } });
    assert.notStrictEqual(s.version, v1);

    // v1 的迟到回包丢弃
    s = reducer(s, {
      type: 'batchResult',
      version: v1,
      results: [{ seatId: 'A1', intervals }],
    });
    assert.strictEqual(deriveSeatView(s)[0].status, 'computing');

    // 最终版本回包生效
    s = runBatch(s);
    assert.strictEqual(deriveSeatView(s)[0].status, 'recheck');
    assert.strictEqual(deriveSeatView(s)[0].current!.length, 1);
  });
});
