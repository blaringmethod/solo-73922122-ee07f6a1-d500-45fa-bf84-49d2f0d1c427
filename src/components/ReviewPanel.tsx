import { useMemo, useState } from 'react';
import type { AppState } from '../state.ts';
import { deriveSeatView } from '../state.ts';
import type { BlockedInterval } from '../types.ts';

type Dispatch = React.Dispatch<import('../state').Action>;
type Filter = 'all' | 'recheck' | 'pending' | 'confirmed' | 'computing';

const STATUS_TEXT: Record<string, string> = {
  pending: '待确认（新结论）',
  recheck: '待复核（区间有变）',
  confirmed: '已确认',
  computing: '待算（不显示旧结论）',
};

function formatIntervals(ivs: BlockedInterval[] | null): string {
  if (ivs === null) return '— 核算中 —';
  if (ivs.length === 0) return '无遮挡';
  return ivs.map((iv) => `[${iv.from}, ${iv.to}]`).join(' ∪ ');
}

export function ReviewPanel({
  state,
  dispatch,
  live,
}: {
  state: AppState;
  dispatch: Dispatch;
  live: { seatId: string; intervals: BlockedInterval[] } | null;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const views = useMemo(() => deriveSeatView(state), [state]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { pending: 0, recheck: 0, confirmed: 0, computing: 0 };
    views.forEach((v) => {
      c[v.status] += 1;
    });
    return c;
  }, [views]);

  const rows = views
    .map((v, i) => ({ seat: state.layout.seats[i], view: v }))
    .filter(({ view }) => filter === 'all' || view.status === filter);

  const selectedSeat = state.selectedSeatId;
  const selectedView = selectedSeat
    ? views[state.layout.seats.findIndex((s) => s.id === selectedSeat)]
    : null;

  return (
    <section className="panel review-panel">
      <h2>视线复核</h2>

      {state.batchProgress !== null && (
        <div className="progress-bar" role="status">
          <div className="progress-fill" style={{ width: `${Math.round((state.batchProgress ?? 0) * 100)}%` }} />
          <span>全场核算中 {Math.round((state.batchProgress ?? 0) * 100)}%（期间可改布景、选座查当前版）</span>
        </div>
      )}

      <div className="stat-row">
        <span>共 {views.length} 席</span>
        <span className="badge recheck">待复核 {counts.recheck}</span>
        <span className="badge pending">待确认 {counts.pending}</span>
        <span className="badge confirmed">已确认 {counts.confirmed}</span>
        <span className="badge computing">待算 {counts.computing}</span>
      </div>

      {live && (
        <div className="live-box">
          <h3>
            选座 {live.seatId} 的当前遮挡（即时现算 · 布局版本 v{state.version}）
          </h3>
          <p className="interval-text">{formatIntervals(live.intervals)}</p>
          {selectedView && selectedView.confirmedSignature && (
            <p className="muted small">
              上次确认快照：{formatIntervals(selectedView.confirmedSignature)}
              {selectedView.confirmedAt
                ? `（${new Date(selectedView.confirmedAt).toLocaleString()}）`
                : ''}
            </p>
          )}
          <div className="btn-row">
            <button
              type="button"
              className="primary-btn"
              onClick={() =>
                dispatch({
                  type: 'confirmSeat',
                  seatId: live.seatId,
                  intervals: live.intervals,
                  at: Date.now(),
                })
              }
            >
              按当前区间确认本席
            </button>
            {state.confirmations[live.seatId] && (
              <button
                type="button"
                onClick={() => dispatch({ type: 'unconfirmSeat', seatId: live.seatId })}
              >
                撤销确认
              </button>
            )}
          </div>
        </div>
      )}

      <div className="filter-row">
        {(['all', 'recheck', 'pending', 'confirmed', 'computing'] as Filter[]).map((f) => (
          <button
            key={f}
            type="button"
            className={filter === f ? 'chip active' : 'chip'}
            onClick={() => setFilter(f)}
          >
            {f === 'all' ? '全部' : STATUS_TEXT[f]?.split('（')[0]}
          </button>
        ))}
      </div>

      <ul className="item-list review-list">
        {rows.map(({ seat, view }) => (
          <li key={seat.id} className={`review-row status-${view.status}`}>
            <button
              type="button"
              className="link-btn"
              onClick={() =>
                dispatch({
                  type: 'selectSeat',
                  seatId: state.selectedSeatId === seat.id ? null : seat.id,
                })
              }
            >
              {seat.id}
            </button>
            <span className={`status-tag ${view.status}`}>{STATUS_TEXT[view.status]}</span>
            <span className="interval-cell">
              当前：{formatIntervals(view.current)}
              {view.confirmedSignature && (
                <span className="muted small">
                  {' '}
                  ｜ 确认时：{formatIntervals(view.confirmedSignature)}
                </span>
              )}
            </span>
            {view.current !== null && (
              <button
                type="button"
                className="mini-btn"
                onClick={() =>
                  dispatch({
                    type: 'confirmSeat',
                    seatId: seat.id,
                    intervals: view.current!,
                    at: Date.now(),
                  })
                }
              >
                确认
              </button>
            )}
          </li>
        ))}
        {rows.length === 0 && <li className="muted">没有符合筛选的座位</li>}
      </ul>
    </section>
  );
}
