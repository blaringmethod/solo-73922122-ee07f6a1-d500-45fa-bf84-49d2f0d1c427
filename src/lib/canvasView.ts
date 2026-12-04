/**
 * 画布视图变换与拖动数学（纯函数，便于单测）。
 *
 * 关键约束：一次拖动手势期间必须使用「按下瞬间冻结」的同一帧 ViewFrame
 * 完成 客户端 -> viewBox -> 数据 的换算；否则布局包围盒随被拖布景变化会
 * 让缩放/原点在手势中途改变，出现「指针只竖走、布景却横滑」的坐标系漂移。
 */
import type { Layout } from '../types.ts';

/** SVG viewBox 逻辑尺寸（与 <svg viewBox="0 0 ..."> 保持一致） */
export const CANVAS_VIEW_W = 1000;
export const CANVAS_VIEW_H = 620;
/** 内容到 viewBox 边缘的留白（viewBox 单位） */
export const CANVAS_PAD = 40;
/** 拟合布局包围盒时，在数据坐标四个方向外扩的量（与历史视觉一致） */
export const FIT_DATA_PADDING = 10;

/**
 * 数据坐标 -> SVG viewBox 坐标 的仿射帧。
 * 数据 x/y 使用同一个均匀 scale，保证画布上不变形；
 * flip=false 时数据 y 越大越靠屏幕上方（走位线在底部、座位在上方的俯视图）。
 */
export interface ViewFrame {
  minX: number;
  minY: number;
  /** 数据单位 -> viewBox 单位的均匀缩放 */
  scale: number;
  /** 座位位于走位线 y 较小一侧（seats.y < stage.lineY）时翻转 y 轴 */
  flip: boolean;
}

export interface ViewPoint {
  vx: number;
  vy: number;
}

export interface DataPoint {
  x: number;
  y: number;
}

/**
 * 计算把整条走位线、全部座位与布景都框进 viewBox 的拟合帧。
 * 注意：该帧只描述「视图怎么映射」，绝不回写布局坐标；
 * 松手后重新调用本函数即可把落位后的整个布局重新框进画面。
 */
export function computeViewFrame(layout: Layout): ViewFrame {
  const { stage, seats, sets } = layout;
  const flip = seats.some((s) => s.y < stage.lineY);

  const xs = [stage.x1, stage.x2, ...seats.map((s) => s.x), ...sets.flatMap((r) => [r.x, r.x + r.w])];
  const ys = [stage.lineY, ...seats.map((s) => s.y), ...sets.flatMap((r) => [r.y, r.y + r.h])];

  const minX = Math.min(...xs) - FIT_DATA_PADDING;
  const maxX = Math.max(...xs) + FIT_DATA_PADDING;
  const minY = Math.min(...ys) - FIT_DATA_PADDING;
  const maxY = Math.max(...ys) + FIT_DATA_PADDING;
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);

  const scale = Math.min(
    (CANVAS_VIEW_W - CANVAS_PAD * 2) / spanX,
    (CANVAS_VIEW_H - CANVAS_PAD * 2) / spanY,
  );
  return { minX, minY, scale, flip };
}

/** 数据坐标 -> viewBox 坐标 */
export function dataToViewBox(frame: ViewFrame, x: number, y: number): ViewPoint {
  return {
    vx: CANVAS_PAD + (x - frame.minX) * frame.scale,
    vy: frame.flip
      ? CANVAS_PAD + (y - frame.minY) * frame.scale
      : CANVAS_VIEW_H - CANVAS_PAD - (y - frame.minY) * frame.scale,
  };
}

/** viewBox 坐标 -> 数据坐标（dataToViewBox 的严格逆变换） */
export function viewBoxToData(frame: ViewFrame, vx: number, vy: number): DataPoint {
  const x = (vx - CANVAS_PAD) / frame.scale + frame.minX;
  const yRaw = (vy - CANVAS_PAD) / frame.scale + frame.minY;
  const y = frame.flip
    ? yRaw
    : frame.minY + (CANVAS_VIEW_H - CANVAS_PAD * 2) / frame.scale - (yRaw - frame.minY);
  return { x, y };
}

/**
 * 客户端像素 -> SVG viewBox 坐标。
 * 优先使用 SVG 屏幕 CTM 的逆矩阵：自动兼容 CSS 宽度/高度、窄窗口缩放与
 * preserveAspectRatio 留白，避免用 getBoundingClientRect 比例硬算带来的偏差。
 * 环境不支持 CTM/DOMPoint 时回退到按元素盒比例换算。
 */
export function clientToViewBox(svg: SVGSVGElement, clientX: number, clientY: number): ViewPoint {
  const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  if (ctm && typeof DOMPoint !== 'undefined') {
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { vx: p.x, vy: p.y };
  }
  const rect = svg.getBoundingClientRect();
  return {
    vx: ((clientX - rect.left) / Math.max(rect.width, 1)) * CANVAS_VIEW_W,
    vy: ((clientY - rect.top) / Math.max(rect.height, 1)) * CANVAS_VIEW_H,
  };
}

/** 客户端像素 -> 布局数据坐标（使用指定帧；拖动时必须传冻结帧） */
export function clientToData(
  svg: SVGSVGElement,
  frame: ViewFrame,
  clientX: number,
  clientY: number,
): DataPoint {
  const vb = clientToViewBox(svg, clientX, clientY);
  return viewBoxToData(frame, vb.vx, vb.vy);
}

/**
 * 按下点相对布景原点（RectSet.x/y，即数值较小的角）的抓取偏移。
 * 用数据坐标表示，与视图缩放无关；手势期间帧冻结，偏移始终有效。
 */
export interface DragGrab {
  dx: number;
  dy: number;
}

export function grabOffset(pointer: DataPoint, origin: DataPoint): DragGrab {
  return { dx: pointer.x - origin.x, dy: pointer.y - origin.y };
}

/**
 * 由当前指针数据点与固定抓取偏移反算布景新原点。
 * 数学上保证：按下的那个布景点（origin + grab）始终等于当前指针数据点，
 * 因此纯横拖只变 x、纯竖拖只变 y（帧不变时另一轴严格不变）。
 */
export function dragOrigin(pointer: DataPoint, grab: DragGrab): DataPoint {
  return { x: pointer.x - grab.dx, y: pointer.y - grab.dy };
}
