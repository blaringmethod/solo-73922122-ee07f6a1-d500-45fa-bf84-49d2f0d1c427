import type { BlockedInterval, Layout, RectSet, Seat, StageLine } from '../types.ts';
import { MAX_SEATS, MAX_SETS } from '../types.ts';

/** 浮点比较/输出精度：端点保留 6 位小数，签名比对容差 1e-6 */
export const EPS = 1e-9;
export const ROUND = 6;
export const SIG_EPS = 1e-6;

export function round6(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

/** 合并重叠或首尾相接（视线碰边也算遮挡）的闭区间 */
export function mergeIntervals(intervals: BlockedInterval[]): BlockedInterval[] {
  if (intervals.length === 0) return [];
  const sorted = intervals
    .map((iv) => ({ from: iv.from, to: iv.to }))
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const out: BlockedInterval[] = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    // 闭区间：首尾相接也要合并（from <= last.to 即重叠或触碰）
    if (last && iv.from <= last.to + EPS) {
      last.to = Math.max(last.to, iv.to);
    } else {
      out.push({ from: iv.from, to: iv.to });
    }
  }
  return out.map((iv) => ({ from: round6(iv.from), to: round6(iv.to) }));
}

/**
 * 座位看向走位线的视线被一个矩形布景遮挡时，走位线上被遮的闭区间。
 * 原理：对矩形四个角 P 求直线（座位 S -> P）与走位线 y=lineY 的交点
 *   x0 = S.x + (P.x - S.x) * (lineY - S.y) / (P.y - S.y)
 * 四个交点的最小/最大值即被遮区间的两端。视线恰好擦过矩形边/角时
 * 端点仍计入（闭区间语义），满足“碰布景边也算遮挡”。
 * 返回 null 表示该布景不在座位与走位线之间（无遮挡）。
 */
export function projectRect(
  seat: Seat,
  rect: RectSet,
  stage: StageLine,
): BlockedInterval | null {
  const { lineY, x1, x2 } = stage;
  const dySeat = lineY - seat.y;
  if (Math.abs(dySeat) < EPS) return null; // 座位在走位线上，无朝向可言

  const yNearRaw = rect.y;
  const yFarRaw = rect.y + rect.h;
  // 座位与走位线之间的条带 y 范围
  const bandLow = Math.min(seat.y, lineY);
  const bandHigh = Math.max(seat.y, lineY);
  // 矩形与条带在 y 方向求交；超出走位线的部分裁掉，贴线边仍保留
  const yLow = Math.max(yNearRaw, bandLow);
  const yHigh = Math.min(yFarRaw, bandHigh);
  if (yHigh < yLow - EPS) return null; // 与条带无交集：布景不在座位与走位线之间
  const yNear = yLow;
  const yFar = yHigh;

  const corners = [
    { x: rect.x, y: yNear },
    { x: rect.x + rect.w, y: yNear },
    { x: rect.x, y: yFar },
    { x: rect.x + rect.w, y: yFar },
  ];

  let lo = Infinity;
  let hi = -Infinity;
  for (const c of corners) {
    const dy = c.y - seat.y;
    if (Math.abs(dy) < EPS) continue; // 角与座位同高：该方向视线水平，不交到走位线
    // t 是「座位 -> 角点」射线交到走位线的参数；只要与走位线同向（t>0）即可，
    // 角点在走位线远端时 t<1，条带归属已由上面的 y 裁剪保证。
    const t = dySeat / dy;
    if (t <= EPS) continue;
    const x0 = seat.x + (c.x - seat.x) * t;
    if (x0 < lo) lo = x0;
    if (x0 > hi) hi = x0;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;

  // 裁剪到走位线自身范围
  lo = Math.max(lo, x1);
  hi = Math.min(hi, x2);
  if (lo > hi + EPS) return null;
  return { from: lo, to: hi };
}

/** 计算一个座位在当前布局下被全部布景遮挡、合并后的区间 */
export function blockedIntervalsForSeat(layout: Layout, seatId: string): BlockedInterval[] {
  const seat = layout.seats.find((s) => s.id === seatId);
  if (!seat) return [];
  const raw: BlockedInterval[] = [];
  for (const rect of layout.sets) {
    const iv = projectRect(seat, rect, layout.stage);
    if (iv) raw.push(iv);
  }
  return mergeIntervals(raw);
}

/** 批量计算，供 Web Worker 调用；按座位顺序返回，便于分块 */
export function computeBatch(
  layout: Layout,
  seatIds: string[],
): { seatId: string; intervals: BlockedInterval[] }[] {
  return seatIds.map((seatId) => ({
    seatId,
    intervals: blockedIntervalsForSeat(layout, seatId),
  }));
}

/** 两个已合并区间列表是否表示同一份遮挡结论（容差 1e-6） */
export function sameIntervals(a: BlockedInterval[], b: BlockedInterval[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((iv, i) =>
    Math.abs(iv.from - b[i].from) <= SIG_EPS && Math.abs(iv.to - b[i].to) <= SIG_EPS,
  );
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/** 录入校验：数量上限、矩形为正、所有座位在走位线同一侧 */
export function validateLayout(layout: Layout): ValidationResult {
  const errors: string[] = [];
  const { stage, seats, sets } = layout;

  if (!Number.isFinite(stage.x1) || !Number.isFinite(stage.x2) || !Number.isFinite(stage.lineY)) {
    errors.push('走位线坐标必须是有限数字');
  } else if (stage.x2 < stage.x1) {
    errors.push('走位线 x2 必须不小于 x1');
  }
  if (seats.length > MAX_SEATS) errors.push(`座位最多 ${MAX_SEATS} 个，当前 ${seats.length} 个`);
  if (sets.length > MAX_SETS) errors.push(`布景最多 ${MAX_SETS} 个，当前 ${sets.length} 个`);

  const ids = new Set<string>();
  seats.forEach((s, i) => {
    if (!Number.isFinite(s.x) || !Number.isFinite(s.y)) errors.push(`座位 #${i + 1} 坐标非法`);
    if (ids.has(s.id)) errors.push(`座位号重复：${s.id}`);
    ids.add(s.id);
    if (Number.isFinite(stage.lineY) && Math.abs(s.y - stage.lineY) < EPS) {
      errors.push(`座位 ${s.id || i + 1} 落在走位线上，必须位于走位线同一侧`);
    }
  });

  let side: 1 | -1 | 0 = 0;
  for (const s of seats) {
    if (!Number.isFinite(s.y) || !Number.isFinite(stage.lineY)) continue;
    const d: 1 | -1 = s.y > stage.lineY ? 1 : -1;
    if (side === 0) side = d;
    else if (d !== side) {
      errors.push('所有座位必须位于走位线的同一侧');
      break;
    }
  }

  sets.forEach((r, i) => {
    if (!Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.w) || !Number.isFinite(r.h)) {
      errors.push(`布景 #${i + 1} 坐标非法`);
    } else if (r.w <= 0 || r.h <= 0) {
      errors.push(`布景 #${i + 1} 的宽和高必须为正数`);
    }
  });

  return { ok: errors.length === 0, errors };
}
