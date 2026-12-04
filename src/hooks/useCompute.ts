import { useEffect, useMemo, useRef, type Dispatch } from 'react';
import type { AppState, Action } from '../state.ts';
import type { BlockedInterval } from '../types.ts';
import { blockedIntervalsForSeat } from '../lib/geometry.ts';
import type { ComputeResponse } from '../worker.ts';

const CHUNK_SIZE = 25;

/**
 * 后台整轮核算：
 * - 布局版本变化即重新分片派发，旧版本回包由 reducer 直接丢弃
 * - 计算期间用户仍可改布景（再次触发版本推进）或选座即时查询
 */
export function useBatchCompute(state: AppState, dispatch: Dispatch<Action>): void {
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => {
    const worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = (ev: MessageEvent<ComputeResponse>) => {
      const msg = ev.data;
      if (msg.type !== 'result') return;
      dispatch({ type: 'batchResult', version: msg.version, results: msg.results });
      if (msg.chunkIndex === msg.chunkTotal - 1) {
        dispatch({ type: 'batchDone', version: msg.version });
      }
    };
    return () => worker.terminate();
  }, [dispatch]);

  useEffect(() => {
    const worker = workerRef.current;
    if (!worker) return;
    const ids = state.layout.seats.map((s) => s.id);
    if (ids.length === 0) {
      dispatch({ type: 'batchDone', version: state.version });
      return;
    }
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += CHUNK_SIZE) chunks.push(ids.slice(i, i + CHUNK_SIZE));
    chunks.forEach((seatIds, chunkIndex) => {
      worker.postMessage({
        type: 'compute',
        version: state.version,
        layout: state.layout,
        seatIds,
        chunkIndex,
        chunkTotal: chunks.length,
      });
    });
  }, [state.version, state.layout, dispatch]);
}

/** 选座即时查询：始终在主线程按当前布局现算，不依赖后台缓存 */
export function useLiveSeatQuery(
  state: AppState,
): { seatId: string; intervals: BlockedInterval[] } | null {
  const selectedId = state.selectedSeatId;
  return useMemo(() => {
    if (!selectedId) return null;
    if (!state.layout.seats.some((s) => s.id === selectedId)) return null;
    return {
      seatId: selectedId,
      intervals: blockedIntervalsForSeat(state.layout, selectedId),
    };
  }, [selectedId, state.layout]);
}
