import type { Layout, RectSet, Seat, StageLine } from '../types.ts';

export interface ParseResult<T> {
  rows: T[];
  errors: string[];
}

function parseLines(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/[,\t]/).map((cell) => cell.trim()));
}

/** 座位 CSV：id,x,y（首行可为表头），最多 2000 行 */
export function parseSeatsCsv(text: string): ParseResult<Seat> {
  const errors: string[] = [];
  const rows: Seat[] = [];
  const lines = parseLines(text);
  lines.forEach((cells, i) => {
    if (cells.length < 3) {
      errors.push(`第 ${i + 1} 行字段不足，需要 id,x,y`);
      return;
    }
    const [id, xs, ys] = cells;
    if (/^id$/i.test(id) && i === 0) return; // 跳过表头
    const x = Number(xs);
    const y = Number(ys);
    if (!id) {
      errors.push(`第 ${i + 1} 行座位号为空`);
      return;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      errors.push(`第 ${i + 1} 行（${id}）坐标不是数字`);
      return;
    }
    rows.push({ id, x, y });
  });
  if (rows.length > 2000) errors.push(`座位最多 2000 个，当前解析出 ${rows.length} 个`);
  return { rows, errors };
}

/** 布景 CSV：id,x,y,w,h（首行可为表头），最多 80 行 */
export function parseSetsCsv(text: string): ParseResult<RectSet> {
  const errors: string[] = [];
  const rows: RectSet[] = [];
  const lines = parseLines(text);
  lines.forEach((cells, i) => {
    if (cells.length < 5) {
      errors.push(`第 ${i + 1} 行字段不足，需要 id,x,y,w,h`);
      return;
    }
    const [id, xs, ys, ws, hs] = cells;
    if (/^id$/i.test(id) && i === 0) return;
    const x = Number(xs);
    const y = Number(ys);
    const w = Number(ws);
    const h = Number(hs);
    if (!id) {
      errors.push(`第 ${i + 1} 行布景号为空`);
      return;
    }
    if ([x, y, w, h].some((v) => !Number.isFinite(v))) {
      errors.push(`第 ${i + 1} 行（${id}）存在非数字字段`);
      return;
    }
    if (w <= 0 || h <= 0) {
      errors.push(`第 ${i + 1} 行（${id}）宽高必须为正数`);
      return;
    }
    rows.push({ id, x, y, w, h });
  });
  if (rows.length > 80) errors.push(`布景最多 80 个，当前解析出 ${rows.length} 个`);
  return { rows, errors };
}

let seq = 0;
export function genId(prefix: string): string {
  seq += 1;
  return `${prefix}${Date.now().toString(36)}${seq}`;
}

/** 内置示例：一条走位线、12 个座位、3 个布景（其中两个投影重叠） */
export function sampleLayout(): Layout {
  const stage: StageLine = { x1: 0, x2: 100, lineY: 0 };
  const seats: Seat[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      seats.push({
        id: `${row + 1}排${col + 1}号`,
        x: 15 + col * (70 / 3),
        y: 60 + row * 25,
      });
    }
  }
  const sets: RectSet[] = [
    { id: '景A-立柱', x: 38, y: 15, w: 6, h: 18 },
    { id: '景B-侧板', x: 44, y: 15, w: 10, h: 14 }, // 与 A 的投影重叠
    { id: '景C-矮台', x: 70, y: 8, w: 12, h: 6 },
  ];
  return { stage, seats, sets };
}

export function emptyLayout(): Layout {
  return {
    stage: { x1: 0, x2: 100, lineY: 0 },
    seats: [],
    sets: [],
  };
}
