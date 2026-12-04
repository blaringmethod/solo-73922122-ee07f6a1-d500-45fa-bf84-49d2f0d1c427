import { useEffect, useMemo, useReducer } from 'react';
import { loadInitialState, persistState, reducer } from './state.ts';
import { useBatchCompute, useLiveSeatQuery } from './hooks/useCompute.ts';
import { StageCanvas } from './components/StageCanvas.tsx';
import { ReviewPanel } from './components/ReviewPanel.tsx';
import { SeatPanel, SetPanel, StageForm } from './components/InputPanels.tsx';
import { emptyLayout, sampleLayout } from './lib/input.ts';
import { validateLayout } from './lib/geometry.ts';

function init() {
  return loadInitialState(() => ({
    layout: sampleLayout(),
    version: 0,
    calcVersion: null,
    calc: {},
    confirmations: {},
    selectedSeatId: null,
    batchProgress: null,
  }));
}

export default function App() {
  const [state, dispatch] = useReducer(reducer, undefined, init);
  useBatchCompute(state, dispatch);
  const live = useLiveSeatQuery(state);
  const validation = useMemo(() => validateLayout(state.layout), [state.layout]);

  useEffect(() => {
    persistState(state);
  }, [state.layout, state.confirmations]);

  return (
    <div className="app">
      <header className="app-header">
        <h1>座位视线复核</h1>
        <div className="header-actions">
          <span className="version-tag">布局版本 v{state.version}</span>
          <button
            type="button"
            onClick={() => dispatch({ type: 'replaceLayout', layout: sampleLayout() })}
          >
            载入示例
          </button>
          <button
            type="button"
            className="danger-btn"
            onClick={() => {
              if (confirm('清空全部录入与确认记录？')) {
                localStorage.removeItem('sightline-review-state-v1');
                dispatch({ type: 'replaceLayout', layout: emptyLayout() });
              }
            }}
          >
            清空
          </button>
        </div>
      </header>

      {!validation.ok && (
        <div className="validation-banner">
          {validation.errors.map((e, i) => (
            <div key={i}>⚠️ {e}</div>
          ))}
        </div>
      )}

      <main className="layout-grid">
        <div className="left-col">
          <StageForm state={state} dispatch={dispatch} />
          <SeatPanel state={state} dispatch={dispatch} />
          <SetPanel state={state} dispatch={dispatch} />
        </div>
        <div className="center-col">
          <section className="panel canvas-panel">
            <h2>俯视示意（点座位查遮挡，拖布景改位置）</h2>
            <StageCanvas state={state} dispatch={dispatch} liveIntervals={live?.intervals ?? []} />
          </section>
        </div>
        <div className="right-col">
          <ReviewPanel state={state} dispatch={dispatch} live={live} />
        </div>
      </main>

      <footer className="app-footer">
        规则：视线碰布景边也算遮挡；重叠/相接区间自动合并；改布景即出新版本，待算座位不显示旧结论；
        区间与上次确认一致时保留确认。
      </footer>
    </div>
  );
}
