/** 领域模型：舞台走位线、座位、布景、遮挡区间 */

/** 水平舞台走位线，y = lineY，x 范围 [x1, x2]（x1 <= x2） */
export interface StageLine {
  x1: number;
  x2: number;
  lineY: number;
}

/** 带号座位，所有座位必须位于走位线的同一侧 */
export interface Seat {
  id: string;
  x: number;
  y: number;
}

/** 轴对齐矩形布景 */
export interface RectSet {
  id: string;
  x: number; // 左下角 x
  y: number; // 左下角 y（数值较小的边）
  w: number; // 宽，> 0
  h: number; // 高，> 0
}

/** 走位线上的遮挡闭区间 [from, to]，from <= to，单位与录入坐标一致 */
export interface BlockedInterval {
  from: number;
  to: number;
}

/** 整个布局：一条走位线 + 座位 + 布景 */
export interface Layout {
  stage: StageLine;
  seats: Seat[];
  sets: RectSet[];
}

export const MAX_SEATS = 2000;
export const MAX_SETS = 80;

/** 每席的确认记录：确认时的区间快照（已归一化合并），空数组=确认时无遮挡 */
export interface Confirmation {
  seatId: string;
  /** 确认时的区间快照（已归一化合并），空数组=确认时无遮挡 */
  signature: BlockedInterval[];
  confirmedAt: number;
}
