import type { BlockedInterval, Layout } from './types.ts';
import { computeBatch } from './lib/geometry.ts';

/** 主线程 -> Worker：计算某版本下一批座位 */
export interface ComputeRequest {
  type: 'compute';
  version: number;
  layout: Layout;
  seatIds: string[];
  /** 本批在整轮核算中的起始序号，用于进度回报 */
  chunkIndex: number;
  chunkTotal: number;
}

/** Worker -> 主线程：一批结果；版本不匹配时主线程直接丢弃 */
export interface ComputeResponse {
  type: 'result';
  version: number;
  chunkIndex: number;
  chunkTotal: number;
  results: { seatId: string; intervals: BlockedInterval[] }[];
}

self.onmessage = (ev: MessageEvent<ComputeRequest>) => {
  const msg = ev.data;
  if (msg.type !== 'compute') return;
  const results = computeBatch(msg.layout, msg.seatIds);
  const res: ComputeResponse = {
    type: 'result',
    version: msg.version,
    chunkIndex: msg.chunkIndex,
    chunkTotal: msg.chunkTotal,
    results,
  };
  (self as unknown as Worker).postMessage(res);
};
