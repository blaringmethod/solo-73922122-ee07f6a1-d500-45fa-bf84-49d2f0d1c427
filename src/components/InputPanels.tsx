import { useState } from 'react';
import type { AppState } from '../state.ts';
import type { RectSet, Seat, StageLine } from '../types.ts';
import { MAX_SEATS, MAX_SETS } from '../types.ts';
import { parseSeatsCsv, parseSetsCsv } from '../lib/input.ts';

type Dispatch = React.Dispatch<import('../state').Action>;

function NumberField(props: {
  label: string;
  value: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="num-field">
      <span>{props.label}</span>
      <input
        type="number"
        value={Number.isFinite(props.value) ? props.value : ''}
        step={props.step ?? 1}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

export function StageForm({ state, dispatch }: { state: AppState; dispatch: Dispatch }) {
  const s = state.layout.stage;
  const patch = (p: Partial<StageLine>) => dispatch({ type: 'patchStage', stage: p });
  return (
    <section className="panel">
      <h2>舞台走位线（水平）</h2>
      <div className="form-row">
        <NumberField label="x1" value={s.x1} onChange={(v) => patch({ x1: v })} />
        <NumberField label="x2" value={s.x2} onChange={(v) => patch({ x2: v })} />
        <NumberField label="lineY" value={s.lineY} onChange={(v) => patch({ lineY: v })} />
      </div>
    </section>
  );
}

export function SeatPanel({ state, dispatch }: { state: AppState; dispatch: Dispatch }) {
  const [id, setId] = useState('');
  const [x, setX] = useState(50);
  const [y, setY] = useState(80);
  const [csv, setCsv] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const { seats } = state.layout;

  const add = () => {
    if (!id.trim()) {
      setErrors(['请填写座位号']);
      return;
    }
    if (seats.some((s) => s.id === id.trim())) {
      setErrors([`座位号 ${id.trim()} 已存在`]);
      return;
    }
    if (seats.length >= MAX_SEATS) {
      setErrors([`座位最多 ${MAX_SEATS} 个`]);
      return;
    }
    const seat: Seat = { id: id.trim(), x, y };
    dispatch({ type: 'addSeat', seat });
    setId('');
    setErrors([]);
  };

  const importCsv = () => {
    const { rows, errors: errs } = parseSeatsCsv(csv);
    setErrors(errs);
    if (rows.length === 0) return;
    const known = new Set(seats.map((s) => s.id));
    const dup = rows.filter((r) => known.has(r.id)).map((r) => r.id);
    if (dup.length) setErrors((e) => [...e, `与现有座位号重复：${dup.join('、')}`]);
    const merged = [...seats, ...rows.filter((r) => !known.has(r.id))].slice(0, MAX_SEATS);
    dispatch({ type: 'bulkSeats', seats: merged });
    setCsv('');
  };

  return (
    <section className="panel">
      <h2>
        座位（{seats.length}/{MAX_SEATS}，须在走位线同一侧）
      </h2>
      <div className="form-row">
        <label className="num-field">
          <span>座位号</span>
          <input value={id} onChange={(e) => setId(e.target.value)} placeholder="如 A1" />
        </label>
        <NumberField label="x" value={x} onChange={setX} />
        <NumberField label="y" value={y} onChange={setY} />
        <button type="button" onClick={add}>
          加座
        </button>
      </div>
      <details>
        <summary>CSV 批量导入（id,x,y，每行一个，逗号或 Tab 分隔）</summary>
        <textarea
          value={csv}
          onChange={(e) => setCsv(e.target.value)}
          rows={4}
          placeholder={'id,x,y\nA1,10,80\nA2,20,80'}
        />
        <button type="button" onClick={importCsv}>
          导入
        </button>
      </details>
      {errors.length > 0 && (
        <ul className="error-list">
          {errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
      <ul className="item-list compact">
        {seats.map((s) => (
          <li key={s.id} className={s.id === state.selectedSeatId ? 'active' : ''}>
            <button
              type="button"
              className="link-btn"
              onClick={() =>
                dispatch({
                  type: 'selectSeat',
                  seatId: state.selectedSeatId === s.id ? null : s.id,
                })
              }
            >
              {s.id}
            </button>
            <span className="muted">
              ({s.x}, {s.y})
            </span>
            <button
              type="button"
              className="danger-btn"
              onClick={() => dispatch({ type: 'removeSeat', seatId: s.id })}
            >
              删
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SetPanel({ state, dispatch }: { state: AppState; dispatch: Dispatch }) {
  const [draft, setDraft] = useState<RectSet>({ id: '', x: 40, y: 20, w: 10, h: 10 });
  const [csv, setCsv] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const { sets } = state.layout;

  const add = () => {
    if (!draft.id.trim()) {
      setErrors(['请填写布景号']);
      return;
    }
    if (sets.some((r) => r.id === draft.id.trim())) {
      setErrors([`布景号 ${draft.id.trim()} 已存在`]);
      return;
    }
    if (sets.length >= MAX_SETS) {
      setErrors([`布景最多 ${MAX_SETS} 个`]);
      return;
    }
    if (draft.w <= 0 || draft.h <= 0) {
      setErrors(['宽和高必须为正数']);
      return;
    }
    dispatch({ type: 'addSet', set: { ...draft, id: draft.id.trim() } });
    setDraft({ id: '', x: draft.x, y: draft.y, w: draft.w, h: draft.h });
    setErrors([]);
  };

  const importCsv = () => {
    const { rows, errors: errs } = parseSetsCsv(csv);
    setErrors(errs);
    if (rows.length === 0) return;
    const known = new Set(sets.map((r) => r.id));
    const dup = rows.filter((r) => known.has(r.id)).map((r) => r.id);
    if (dup.length) setErrors((e) => [...e, `与现有布景号重复：${dup.join('、')}`]);
    const merged = [...sets, ...rows.filter((r) => !known.has(r.id))].slice(0, MAX_SETS);
    dispatch({ type: 'replaceLayout', layout: { ...state.layout, sets: merged } });
    setCsv('');
  };

  return (
    <section className="panel">
      <h2>
        矩形布景（{sets.length}/{MAX_SETS}，轴对齐，可在画布拖拽）
      </h2>
      <div className="form-row wrap">
        <label className="num-field">
          <span>布景号</span>
          <input value={draft.id} onChange={(e) => setDraft({ ...draft, id: e.target.value })} />
        </label>
        <NumberField label="x" value={draft.x} onChange={(v) => setDraft({ ...draft, x: v })} />
        <NumberField label="y" value={draft.y} onChange={(v) => setDraft({ ...draft, y: v })} />
        <NumberField label="宽w" value={draft.w} onChange={(v) => setDraft({ ...draft, w: v })} />
        <NumberField label="高h" value={draft.h} onChange={(v) => setDraft({ ...draft, h: v })} />
        <button type="button" onClick={add}>
          加布景
        </button>
      </div>
      <details>
        <summary>CSV 批量导入（id,x,y,w,h）</summary>
        <textarea
          value={csv}
          onChange={(e) => setCsv(e.target.value)}
          rows={4}
          placeholder={'id,x,y,w,h\nR1,40,20,10,10'}
        />
        <button type="button" onClick={importCsv}>
          导入
        </button>
      </details>
      {errors.length > 0 && (
        <ul className="error-list">
          {errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
      <ul className="item-list">
        {sets.map((r) => (
          <li key={r.id}>
            <span className="set-name">{r.id}</span>
            <div className="set-fields">
              <NumberField label="x" value={r.x} onChange={(v) => dispatch({ type: 'updateSet', setId: r.id, patch: { x: v } })} />
              <NumberField label="y" value={r.y} onChange={(v) => dispatch({ type: 'updateSet', setId: r.id, patch: { y: v } })} />
              <NumberField label="w" value={r.w} onChange={(v) => dispatch({ type: 'updateSet', setId: r.id, patch: { w: v } })} />
              <NumberField label="h" value={r.h} onChange={(v) => dispatch({ type: 'updateSet', setId: r.id, patch: { h: v } })} />
            </div>
            <button type="button" className="danger-btn" onClick={() => dispatch({ type: 'removeSet', setId: r.id })}>
              撤布景
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
