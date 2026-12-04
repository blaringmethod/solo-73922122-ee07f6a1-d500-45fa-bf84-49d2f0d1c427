import type { BlockedInterval, Confirmation, Layout, RectSet, Seat, StageLine } from './types.ts';
import { sameIntervals } from './lib/geometry.ts';

/** 每席当前版本的核算结果缓存；version 过期即整体清空，绝不展示旧结论 */
export interface CalcEntry {
  intervals: BlockedInterval[];
}

export interface AppState {
  layout: Layout;
  /** 布局版本：任何影响遮挡几何的录入改动都会 +1，并使核算缓存作废 */
  version: number;
  /** 核算缓存对应的版本；与 version 不一致表示正在等待重算 */
  calcVersion: number | null;
  calc: Record<string, CalcEntry>;
  confirmations: Record<string, Confirmation>;
  selectedSeatId: string | null;
  /** 后台整轮核算的进度（0~1），无任务时为 null */
  batchProgress: number | null;
}

export type Action =
  | { type: 'replaceLayout'; layout: Layout }
  | { type: 'patchStage'; stage: Partial<StageLine> }
  | { type: 'addSeat'; seat: Seat }
  | { type: 'updateSeat'; seatId: string; patch: Partial<Seat> }
  | { type: 'removeSeat'; seatId: string }
  | { type: 'bulkSeats'; seats: Seat[] }
  | { type: 'addSet'; set: RectSet }
  | { type: 'updateSet'; setId: string; patch: Partial<RectSet> }
  | { type: 'removeSet'; setId: string }
  | { type: 'selectSeat'; seatId: string | null }
  | { type: 'batchResult'; version: number; results: { seatId: string; intervals: BlockedInterval[] }[] }
  | { type: 'batchDone'; version: number }
  | { type: 'confirmSeat'; seatId: string; intervals: BlockedInterval[]; at: number }
  | { type: 'unconfirmSeat'; seatId: string };

const STORAGE_KEY = 'sightline-review-state-v1';

/** 使核算缓存作废：版本推进、清空缓存与进度（确认记录保留） */
function invalidate(s: AppState): AppState {
  return {
    ...s,
    version: s.version + 1,
    calcVersion: null,
    calc: {},
    batchProgress: null,
  };
}

function updateSeatIn(layout: Layout, seatId: string, patch: Partial<Seat>): Seat[] {
  return layout.seats.map((s) => (s.id === seatId ? { ...s, ...patch } : s));
}

function updateSetIn(layout: Layout, setId: string, patch: Partial<RectSet>): RectSet[] {
  return layout.sets.map((r) => (r.id === setId ? { ...r, ...patch } : r));
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'replaceLayout':
      return invalidate({ ...state, layout: action.layout, selectedSeatId: null });

    case 'patchStage':
      return invalidate({
        ...state,
        layout: { ...state.layout, stage: { ...state.layout.stage, ...action.stage } },
      });

    case 'addSeat':
      return invalidate({
        ...state,
        layout: { ...state.layout, seats: [...state.layout.seats, action.seat] },
      });

    case 'bulkSeats':
      return invalidate({
        ...state,
        layout: { ...state.layout, seats: action.seats },
        selectedSeatId: null,
      });

    case 'updateSeat':
      return invalidate({
        ...state,
        layout: { ...state.layout, seats: updateSeatIn(state.layout, action.seatId, action.patch) },
      });

    case 'removeSeat': {
      const confirmations = { ...state.confirmations };
      delete confirmations[action.seatId];
      const calc = { ...state.calc };
      delete calc[action.seatId];
      return invalidate({
        ...state,
        confirmations,
        calc,
        selectedSeatId: state.selectedSeatId === action.seatId ? null : state.selectedSeatId,
        layout: {
          ...state.layout,
          seats: state.layout.seats.filter((s) => s.id !== action.seatId),
        },
      });
    }

    case 'addSet':
      return invalidate({
        ...state,
        layout: { ...state.layout, sets: [...state.layout.sets, action.set] },
      });

    case 'updateSet':
      return invalidate({
        ...state,
        layout: { ...state.layout, sets: updateSetIn(state.layout, action.setId, action.patch) },
      });

    case 'removeSet':
      return invalidate({
        ...state,
        layout: { ...state.layout, sets: state.layout.sets.filter((r) => r.id !== action.setId) },
      });

    case 'selectSeat':
      return { ...state, selectedSeatId: action.seatId };

    case 'batchResult': {
      // 只接受当前版本的结果；改布景产生的旧批次直接丢弃
      if (action.version !== state.version) return state;
      const calc = { ...state.calc };
      for (const r of action.results) calc[r.seatId] = { intervals: r.intervals };
      return {
        ...state,
        calc,
        calcVersion: action.version,
        batchProgress:
          action.results.length > 0
            ? Math.max(state.batchProgress ?? 0, Object.keys(calc).length / state.layout.seats.length)
            : state.batchProgress,
      };
    }

    case 'batchDone': {
      if (action.version !== state.version) return state;
      return { ...state, batchProgress: null, calcVersion: action.version };
    }

    case 'confirmSeat': {
      const confirmation: Confirmation = {
        seatId: action.seatId,
        signature: action.intervals.map((iv) => ({ ...iv })),
        confirmedAt: action.at,
      };
      return {
        ...state,
        confirmations: { ...state.confirmations, [action.seatId]: confirmation },
      };
    }

    case 'unconfirmSeat': {
      const confirmations = { ...state.confirmations };
      delete confirmations[action.seatId];
      return { ...state, confirmations };
    }

    default:
      return state;
  }
}

export type SeatStatus = 'pending' | 'recheck' | 'confirmed' | 'computing';

/**
 * 派生源数据：
 * - computing：本轮布局尚未核算到该席，不展示任何旧区间
 * - confirmed：已核算，且当前区间与上次确认快照一致（换布景但区间相同也保留）
 * - recheck：已核算，从未确认或区间与快照不同
 */
export function deriveSeatView(
  state: AppState,
): {
  status: SeatStatus;
  current: BlockedInterval[] | null;
  confirmedSignature: BlockedInterval[] | null;
  confirmedAt: number | null;
}[] {
  const onCurrentVersion = state.calcVersion === state.version;
  return state.layout.seats.map((seat) => {
    const entry = onCurrentVersion ? state.calc[seat.id] : undefined;
    const conf = state.confirmations[seat.id];
    if (!entry) {
      return {
        status: 'computing' as const,
        current: null,
        confirmedSignature: conf ? conf.signature : null,
        confirmedAt: conf ? conf.confirmedAt : null,
      };
    }
    const confirmed = conf ? sameIntervals(conf.signature, entry.intervals) : false;
    return {
      status: confirmed ? ('confirmed' as const) : conf ? ('recheck' as const) : ('pending' as const),
      current: entry.intervals,
      confirmedSignature: conf ? conf.signature : null,
      confirmedAt: conf ? conf.confirmedAt : null,
    };
  });
}

export function loadInitialState(fallback: () => AppState): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback();
    const parsed = JSON.parse(raw) as { layout: Layout; confirmations: Record<string, Confirmation> };
    if (!parsed.layout || !Array.isArray(parsed.layout.seats)) return fallback();
    return {
      layout: parsed.layout,
      version: 1,
      calcVersion: null,
      calc: {},
      confirmations: parsed.confirmations ?? {},
      selectedSeatId: null,
      batchProgress: null,
    };
  } catch {
    return fallback();
  }
}

export function persistState(state: AppState): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ layout: state.layout, confirmations: state.confirmations }),
    );
  } catch {
    // 存储不可用时静默降级，不影响页面功能
  }
}
