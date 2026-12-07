import type { Task } from '@/types';
import { BAR_HEIGHT, ROW_HEIGHT } from './ganttLayout';

/** Horizontal run leaving a source bar */
export const EXIT_STUB = 10;

/** Horizontal run entering a target bar (fits 3px tip gap + 7px arrowhead + 2px stem overlap) */
export const ENTRY_STUB = 12;

/** @deprecated Use EXIT_STUB / ENTRY_STUB. Kept as alias to ENTRY_STUB for callers. */
export const ARROW_STUB = ENTRY_STUB;

/**
 * Smallest horizontal gap that fits a direct 3-segment Z-shape with full exit and entry stubs.
 * Below this (`0 <= dx < 22` compact gutter step, `dx < 0` gutter return), arrows route through
 * the row-divider gutter so they never hug the source bar edge or squeeze the arrowhead.
 */
export const ARROW_DIRECT_MIN_GAP = EXIT_STUB + ENTRY_STUB;

/** Vertical offset of the primary gutter lane: centered on the row divider (`±ROW_HEIGHT/2`). */
export const ARROW_LANE_OFFSET = ROW_HEIGHT / 2;

/** Offset step between parallel tracks in a row-divider gutter, in px. */
export const ARROW_LANE_STAGGER_STEP = 3;

/** Maximum deviation from the row divider so gutter lanes always stay >= 2px clear of adjacent bars. */
export const ARROW_LANE_MAX_DEVIATION = Math.max(0, ROW_HEIGHT / 2 - BAR_HEIGHT / 2 - 2);

/** Number of stagger steps allowed on either side of the row divider. */
export const ARROW_LANE_MAX_STEPS = Math.floor(ARROW_LANE_MAX_DEVIATION / ARROW_LANE_STAGGER_STEP);

/** Default corner radius for rounded elbows in px */
export const ARROW_CORNER_RADIUS = 6;

/** Offset step for staggering unrelated overlapping vertical tracks in px */
export const ARROW_STAGGER_STEP = 6;

/** Overlap needed (in px) before two runs count as colliding on the same track */
const MIN_TRACK_OVERLAP = 2;

export interface ArrowEndpoints {
  /** Right edge of the source bar */
  fromX: number;
  /** Vertical center of the source bar */
  fromY: number;
  /** Left edge of the target bar */
  toX: number;
  /** Vertical center of the target bar */
  toY: number;
}

export interface ArrowPathOptions {
  /** Maximum corner radius for rounded elbows in px. Defaults to ARROW_CORNER_RADIUS (6). */
  cornerRadius?: number;
  /** Minimum X coordinate allowed for vertical columns (e.g. `timelineLeft + 2`). */
  minX?: number;
  /** Absolute x of a forward arrow's vertical run. Defaults to `fromX + EXIT_STUB` (clamped by `minX`). */
  turnX?: number;
  /** Absolute x of a gutter arrow's drop from the source bar to its lane. */
  exitX?: number;
  /** Absolute x of a gutter arrow's run from its lane up/down into the target row. */
  entryX?: number;
  /** Absolute y of a horizontal row-divider lane (compact or backward arrow). */
  laneY?: number;
}

export interface ObstacleRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Optional owner key (issue id or rowKey) to ignore false self-bar hits when clamped */
  ownerId?: string;
  kind?: 'bar' | 'label' | 'milestone';
}

export interface BarRect {
  rowKey: string;
  id: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  centerY: number;
}

export interface BarRectIndex {
  byRowKey: Map<string, BarRect>;
  byId: Map<string, BarRect[]>;
}

export interface DependencyArrowEdge extends ArrowEndpoints {
  sourceId: string;
  targetId: string;
  [key: string]: unknown;
}

export interface RoutedDependencyArrow extends DependencyArrowEdge {
  path: string;
  /** How far the arrow's vertical run was moved from its own default column (exit column for gutter arrows) */
  midXOffset: number;
  /** How far the arrow's lane was moved from its default row divider */
  laneYOffset: number;
  /** True when the chosen vertical column crosses at least one obstacle rect */
  hasObstacleCrossing?: boolean;
}

export interface RouteDependencyArrowsOptions {
  cornerRadius?: number;
  staggerStep?: number;
  /** Minimum X coordinate allowed for vertical columns (e.g. `timelineLeft + 2`) */
  minX?: number;
  /** Per-row obstacles (bars, narrow labels, milestone pills) for lowest-collision column selection */
  obstacles?: readonly ObstacleRect[];
}

export interface Point {
  x: number;
  y: number;
}

export const round = (n: number) => Math.round(n * 10) / 10;

/** Gap left between the bar's left edge and the arrowhead tip so `ring-2 ring-offset-1` (3px) never clips it. */
export const ARROWHEAD_TIP_GAP = 3;
const ARROWHEAD_LEN = 7;
const ARROWHEAD_HALF_H = 3.5;

function getLastXBeforeFinalH(prefix: string): number | null {
  let x: number | null = null;
  for (const cmd of prefix.trim().split(/\s(?=[MHVLQA])/)) {
    const [op, ...args] = cmd.split(/\s+/);
    if (op === 'M' || op === 'L' || op === 'H') {
      x = Number(args[0]);
    } else if (op === 'Q') {
      const nums = args.join(' ').replace(/,/g, ' ').trim().split(/\s+/).map(Number);
      x = nums[2] ?? null;
    } else if (op === 'A') {
      x = Number(args[5]);
    }
  }
  return x;
}

/**
 * Trim the final horizontal entry segment so the stroke ends inside the explicit triangle
 * arrowhead, and build the arrowhead `<path>` triangle whose tip sits `ARROWHEAD_TIP_GAP` short of `toX`.
 */
export function buildArrowGeometry(path: string, toX: number, toY: number): { stemPath: string; headPath: string } {
  const tipX = round(toX - ARROWHEAD_TIP_GAP);
  const baseX = round(tipX - ARROWHEAD_LEN);
  const headPath = `M ${String(baseX)} ${String(round(toY - ARROWHEAD_HALF_H))} L ${String(tipX)} ${String(round(toY))} L ${String(baseX)} ${String(round(toY + ARROWHEAD_HALF_H))} Z`;

  const match = path.match(/^(.*\S)\s+H\s+(-?[\d.]+)$/);
  const prefix = match?.[1];
  if (!prefix) {
    return { stemPath: path, headPath };
  }
  const prevX = getLastXBeforeFinalH(prefix);
  const stemEndX = round(tipX - 4);
  if (prevX !== null && stemEndX <= prevX + 0.1) {
    return { stemPath: prefix, headPath };
  }
  return { stemPath: `${prefix} H ${String(stemEndX)}`, headPath };
}

export function formatArrowTooltip(arrow: {
  sourceId: string;
  targetId: string;
  violated: boolean;
  conflictCount: number;
  crossProject: boolean;
  members: Array<{ sourceId: string; targetId: string }>;
}): string {
  const members = arrow.members.length > 0 ? arrow.members : [{ sourceId: arrow.sourceId, targetId: arrow.targetId }];
  const crossSuffix = arrow.crossProject ? ' · Cross-project' : '';
  if (members.length > 1) {
    const conflictSuffix =
      arrow.conflictCount > 0
        ? ` (${String(arrow.conflictCount)} ${arrow.conflictCount === 1 ? 'conflict' : 'conflicts'})`
        : '';
    return `${String(members.length)} dependencies${conflictSuffix}${crossSuffix}: ${arrow.sourceId} → ${arrow.targetId}`;
  }
  const m = members[0] ?? { sourceId: arrow.sourceId, targetId: arrow.targetId };
  const conflictSuffix = arrow.violated ? ' (conflict)' : '';
  return `${m.sourceId} blocks ${m.targetId}${conflictSuffix}${crossSuffix}`;
}

export function isValidBarRect(rect: Pick<BarRect, 'left' | 'right' | 'top' | 'bottom'>): boolean {
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.right) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.bottom) &&
    rect.right - rect.left > 0 &&
    rect.bottom - rect.top > 0
  );
}

export function buildBarRectIndex(bars: readonly BarRect[]): BarRectIndex {
  const byRowKey = new Map<string, BarRect>();
  const byId = new Map<string, BarRect[]>();
  for (const bar of bars) {
    if (!isValidBarRect(bar)) continue;
    if (!byRowKey.has(bar.rowKey)) {
      byRowKey.set(bar.rowKey, bar);
    }
    let list = byId.get(bar.id);
    if (!list) {
      list = [];
      byId.set(bar.id, list);
    }
    list.push(bar);
  }
  return { byRowKey, byId };
}

function sharedRowKeyPrefixDepth(a: string, b: string): number {
  const pa = a.split('/');
  const pb = b.split('/');
  const limit = Math.min(pa.length - 1, pb.length - 1);
  let depth = 0;
  while (depth < limit && pa[depth] === pb[depth]) depth++;
  return depth;
}

/**
 * Resolve source and target bar rects for an edge, preferring exact `rowKey` matches
 * (for collapsed roll-up anchors) and disambiguating duplicate `id` occurrences (when
 * shared projects appear under multiple initiatives) by deepest shared container prefix
 * and minimum vertical distance.
 */
export function resolveBarPair(
  sourceId: string,
  targetId: string,
  index: BarRectIndex,
): { source: BarRect; target: BarRect } | null {
  const srcExact = index.byRowKey.get(sourceId);
  const dstExact = index.byRowKey.get(targetId);
  const srcCandidates = srcExact ? [srcExact] : (index.byId.get(sourceId) ?? []);
  const dstCandidates = dstExact ? [dstExact] : (index.byId.get(targetId) ?? []);

  let bestSource = srcCandidates[0];
  let bestTarget = dstCandidates[0];
  if (!bestSource || !bestTarget) return null;
  if (srcCandidates.length === 1 && dstCandidates.length === 1) {
    return { source: bestSource, target: bestTarget };
  }
  let bestDepth = -1;
  let bestDist = Infinity;

  for (const s of srcCandidates) {
    for (const d of dstCandidates) {
      const depth = sharedRowKeyPrefixDepth(s.rowKey, d.rowKey);
      const dist = Math.abs(s.centerY - d.centerY);
      if (depth > bestDepth || (depth === bestDepth && dist < bestDist)) {
        bestDepth = depth;
        bestDist = dist;
        bestSource = s;
        bestTarget = d;
      }
    }
  }
  return { source: bestSource, target: bestTarget };
}

/** Drop repeated points and the middle points of collinear runs */
function simplifyWaypoints(points: Point[]): Point[] {
  const first = points[0];
  if (!first) return [];
  const pts: Point[] = [first];
  for (let i = 1; i < points.length; i++) {
    const prev = pts[pts.length - 1];
    const curr = points[i];
    if (!prev || !curr) continue;
    if (Math.abs(curr.x - prev.x) < 0.05 && Math.abs(curr.y - prev.y) < 0.05) {
      continue;
    }
    pts.push(curr);
  }

  const simplified: Point[] = [];
  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    if (!curr) continue;
    if (i === 0 || i === pts.length - 1) {
      simplified.push(curr);
      continue;
    }
    const prev = simplified[simplified.length - 1];
    const next = pts[i + 1];
    if (!prev || !next) {
      simplified.push(curr);
      continue;
    }
    const isCollinearX = Math.abs(prev.x - curr.x) < 0.05 && Math.abs(curr.x - next.x) < 0.05;
    const isCollinearY = Math.abs(prev.y - curr.y) < 0.05 && Math.abs(curr.y - next.y) < 0.05;
    if (!isCollinearX && !isCollinearY) {
      simplified.push(curr);
    }
  }
  return simplified;
}

/**
 * Build an SVG path with rounded 90-degree elbows between an orthogonal sequence of points.
 * Corner radii are clamped dynamically so adjacent corners on short segments never
 * collide, invert, or overshoot.
 */
export function buildRoundedPath(points: Point[], maxRadius = ARROW_CORNER_RADIUS): string {
  const p0 = points[0];
  if (!p0) return '';
  if (points.length === 1) return `M ${String(round(p0.x))} ${String(round(p0.y))}`;

  const simplified = simplifyWaypoints(points);

  const s0 = simplified[0];
  const s1 = simplified[1];
  if (!s0 || !s1) {
    return `M ${String(round(p0.x))} ${String(round(p0.y))}`;
  }
  if (simplified.length === 2) {
    if (Math.abs(s0.y - s1.y) < 0.05) {
      return `M ${String(round(s0.x))} ${String(round(s0.y))} H ${String(round(s1.x))}`;
    }
    if (Math.abs(s0.x - s1.x) < 0.05) {
      return `M ${String(round(s0.x))} ${String(round(s0.y))} V ${String(round(s1.y))}`;
    }
    return `M ${String(round(s0.x))} ${String(round(s0.y))} L ${String(round(s1.x))} ${String(round(s1.y))}`;
  }

  const segLens: number[] = [];
  for (let i = 0; i < simplified.length - 1; i++) {
    const a = simplified[i];
    const b = simplified[i + 1];
    if (!a || !b) continue;
    segLens.push(Math.hypot(b.x - a.x, b.y - a.y));
  }

  const n = simplified.length;
  const radii: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const inLen = segLens[i - 1] ?? 0;
    const outLen = segLens[i] ?? 0;
    const r = Math.max(0, Math.min(maxRadius, inLen / 2, outLen / 2));
    radii.push(r);
  }

  const parts: string[] = [`M ${String(round(s0.x))} ${String(round(s0.y))}`];
  let curX = s0.x;
  let curY = s0.y;

  for (let i = 1; i < n - 1; i++) {
    const prev = simplified[i - 1];
    const vertex = simplified[i];
    const next = simplified[i + 1];
    const r = radii[i - 1] ?? 0;
    const inLen = segLens[i - 1] ?? 0;
    const outLen = segLens[i] ?? 0;
    if (!prev || !vertex || !next || inLen === 0 || outLen === 0) continue;

    const inDx = vertex.x - prev.x;
    const inDy = vertex.y - prev.y;
    const inUx = inDx / inLen;
    const inUy = inDy / inLen;

    const outDx = next.x - vertex.x;
    const outDy = next.y - vertex.y;
    const outUx = outDx / outLen;
    const outUy = outDy / outLen;

    if (r > 0.05) {
      const startX = vertex.x - r * inUx;
      const startY = vertex.y - r * inUy;
      const endX = vertex.x + r * outUx;
      const endY = vertex.y + r * outUy;

      if (Math.abs(curX - startX) > 0.05 || Math.abs(curY - startY) > 0.05) {
        if (Math.abs(curY - startY) < 0.05) {
          parts.push(`H ${String(round(startX))}`);
        } else if (Math.abs(curX - startX) < 0.05) {
          parts.push(`V ${String(round(startY))}`);
        } else {
          parts.push(`L ${String(round(startX))} ${String(round(startY))}`);
        }
      }

      parts.push(
        `Q ${String(round(vertex.x))} ${String(round(vertex.y))}, ${String(round(endX))} ${String(round(endY))}`,
      );
      curX = endX;
      curY = endY;
    } else {
      if (Math.abs(curY - vertex.y) < 0.05) {
        parts.push(`H ${String(round(vertex.x))}`);
      } else if (Math.abs(curX - vertex.x) < 0.05) {
        parts.push(`V ${String(round(vertex.y))}`);
      } else {
        parts.push(`L ${String(round(vertex.x))} ${String(round(vertex.y))}`);
      }
      curX = vertex.x;
      curY = vertex.y;
    }
  }

  const dest = simplified[n - 1];
  if (dest && (Math.abs(curX - dest.x) > 0.05 || Math.abs(curY - dest.y) > 0.05)) {
    if (Math.abs(curY - dest.y) < 0.05) {
      parts.push(`H ${String(round(dest.x))}`);
    } else if (Math.abs(curX - dest.x) < 0.05) {
      parts.push(`V ${String(round(dest.y))}`);
    } else {
      parts.push(`L ${String(round(dest.x))} ${String(round(dest.y))}`);
    }
  }

  return parts.join(' ');
}

function defaultTurnX({ fromX }: { fromX: number }): number {
  return fromX + EXIT_STUB;
}

/** -1 when a gutter arrow's lane runs above its source bar, +1 when below */
function laneDirection({ fromY, toY }: { fromY: number; toY: number }): 1 | -1 {
  return toY < fromY ? -1 : 1;
}

/**
 * 3-state orthogonal waypoints of a finish-to-start connector between two task bars:
 * - `dx >= 22`: forward Z-shape into the empty left corridor of `toY`
 * - `0 <= dx < 22`: compact gutter step via row-divider lane
 * - `dx < 0`: gutter return via row-divider lane
 *
 * Explicit `turnX` / `exitX` / `entryX` / `laneY` options (assigned by `routeDependencyArrows`)
 * are used as given, clamped to `minX` when provided.
 */
export function arrowWaypoints({ fromX, fromY, toX, toY }: ArrowEndpoints, options?: ArrowPathOptions): Point[] {
  const dx = toX - fromX;
  const minColX = options?.minX ?? -Infinity;

  if (dx >= ARROW_DIRECT_MIN_GAP) {
    const turnX = Math.max(minColX, options?.turnX ?? defaultTurnX({ fromX }));
    return [
      { x: fromX, y: fromY },
      { x: turnX, y: fromY },
      { x: turnX, y: toY },
      { x: toX, y: toY },
    ];
  }

  const laneY = options?.laneY ?? fromY + laneDirection({ fromY, toY }) * ARROW_LANE_OFFSET;
  const exitX = Math.max(minColX, options?.exitX ?? fromX + EXIT_STUB);
  const entryX = Math.max(minColX, options?.entryX ?? toX - ENTRY_STUB);

  return [
    { x: fromX, y: fromY },
    { x: exitX, y: fromY },
    { x: exitX, y: laneY },
    { x: entryX, y: laneY },
    { x: entryX, y: toY },
    { x: toX, y: toY },
  ];
}

/** Build an orthogonal finish-to-start connector between two task bars with rounded elbows. */
export function buildArrowPath(endpoints: ArrowEndpoints, options?: ArrowPathOptions): string {
  const cornerRadius = options?.cornerRadius ?? ARROW_CORNER_RADIUS;
  return buildRoundedPath(arrowWaypoints(endpoints, options), cornerRadius);
}

interface VerticalSpan {
  y1: number;
  y2: number;
  sourceId: string;
  targetId: string;
}

interface PlacedSpan extends VerticalSpan {
  x: number;
}

interface Column {
  baseX: number;
  minX: number;
  maxX: number;
  firstSign: 1 | -1;
  maxSteps: number;
  allowTargetCorridor: boolean;
  /** Merged vertical interval `[y1, y2]` of this column (common endpoint guarantees union is 1 interval) */
  y1: number;
  y2: number;
  sourceId: string;
  targetId: string;
  spans: VerticalSpan[];
}

interface GutterUnit {
  key: string;
  baseY: number;
  direction: 1 | -1;
  sourceId: string;
  x1: number;
  x2: number;
}

const overlapLength = (a1: number, a2: number, b1: number, b2: number) => Math.min(a2, b2) - Math.max(a1, b1);

const mayShareTrack = (a: { sourceId: string; targetId: string }, b: { sourceId: string; targetId: string }) =>
  a.sourceId === b.sourceId || a.targetId === b.targetId;

class MinHeap<T> {
  private items: T[] = [];
  private readonly compare: (a: T, b: T) => number;
  constructor(compare: (a: T, b: T) => number) {
    this.compare = compare;
  }

  get size(): number {
    return this.items.length;
  }

  peek(): T | undefined {
    return this.items[0];
  }

  push(val: T): void {
    this.items.push(val);
    let i = this.items.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      const cur = this.items[i];
      const par = this.items[p];
      if (cur === undefined || par === undefined || this.compare(cur, par) >= 0) break;
      this.items[i] = par;
      this.items[p] = cur;
      i = p;
    }
  }

  pop(): T | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0 && last !== undefined) {
      this.items[0] = last;
      let i = 0;
      const n = this.items.length;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let smallest = i;
        const smallestItem = this.items[smallest];
        const leftItem = this.items[l];
        if (l < n && leftItem !== undefined && smallestItem !== undefined && this.compare(leftItem, smallestItem) < 0) {
          smallest = l;
        }
        const curSmallest = this.items[smallest];
        const rightItem = this.items[r];
        if (r < n && rightItem !== undefined && curSmallest !== undefined && this.compare(rightItem, curSmallest) < 0) {
          smallest = r;
        }
        if (smallest === i) break;
        const tmp = this.items[i];
        const nextItem = this.items[smallest];
        if (tmp === undefined || nextItem === undefined) break;
        this.items[i] = nextItem;
        this.items[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

/** Deterministic Treap over `y1` augmented with `maxY2` for O(log N) vertical span collision queries */
interface SpanNode {
  span: PlacedSpan;
  maxY2: number;
  priority: number;
  left: SpanNode | null;
  right: SpanNode | null;
}

function updateMaxY2(node: SpanNode): void {
  let max = node.span.y2;
  if (node.left && node.left.maxY2 > max) max = node.left.maxY2;
  if (node.right && node.right.maxY2 > max) max = node.right.maxY2;
  node.maxY2 = max;
}

function rotateRight(y: SpanNode): SpanNode {
  const x = y.left;
  if (!x) return y;
  y.left = x.right;
  x.right = y;
  updateMaxY2(y);
  updateMaxY2(x);
  return x;
}

function rotateLeft(x: SpanNode): SpanNode {
  const y = x.right;
  if (!y) return x;
  x.right = y.left;
  y.left = x;
  updateMaxY2(x);
  updateMaxY2(y);
  return y;
}

function insertSpanNode(root: SpanNode | null, span: PlacedSpan, priority: number): SpanNode {
  if (!root) {
    return { span, maxY2: span.y2, priority, left: null, right: null };
  }
  if (span.y1 <= root.span.y1) {
    root.left = insertSpanNode(root.left, span, priority);
    if (root.left.priority > root.priority) root = rotateRight(root);
  } else {
    root.right = insertSpanNode(root.right, span, priority);
    if (root.right.priority > root.priority) root = rotateLeft(root);
  }
  updateMaxY2(root);
  return root;
}

function hasSpanCollision(
  root: SpanNode | null,
  x: number,
  y1: number,
  y2: number,
  sourceId: string,
  targetId: string,
  minSeparation: number,
): boolean {
  if (!root || root.maxY2 <= y1 + MIN_TRACK_OVERLAP) return false;

  if (root.left && root.left.maxY2 > y1 + MIN_TRACK_OVERLAP) {
    if (hasSpanCollision(root.left, x, y1, y2, sourceId, targetId, minSeparation)) return true;
  }

  const p = root.span;
  if (
    Math.abs(p.x - x) < minSeparation &&
    overlapLength(y1, y2, p.y1, p.y2) > MIN_TRACK_OVERLAP &&
    !mayShareTrack(p, { sourceId, targetId })
  ) {
    return true;
  }

  if (p.y1 < y2 - MIN_TRACK_OVERLAP && root.right) {
    if (hasSpanCollision(root.right, x, y1, y2, sourceId, targetId, minSeparation)) return true;
  }

  return false;
}

/** Static augmented interval tree on `[obs.left, obs.right]` for fast obstacle collision checks */
interface ObstacleNode {
  obs: ObstacleRect;
  maxRight: number;
  left: ObstacleNode | null;
  right: ObstacleNode | null;
}

function buildObstacleTree(sorted: ObstacleRect[], lo: number, hi: number): ObstacleNode | null {
  if (lo > hi) return null;
  const mid = (lo + hi) >> 1;
  const obs = sorted[mid];
  if (!obs) return null;
  const left = buildObstacleTree(sorted, lo, mid - 1);
  const right = buildObstacleTree(sorted, mid + 1, hi);
  let maxRight = obs.right;
  if (left && left.maxRight > maxRight) maxRight = left.maxRight;
  if (right && right.maxRight > maxRight) maxRight = right.maxRight;
  return { obs, maxRight, left, right };
}

function collectObstacleHits(
  node: ObstacleNode | null,
  x: number,
  y1: number,
  y2: number,
  spans: readonly VerticalSpan[],
  outHits: ObstacleRect[],
  maxCount: number,
): number {
  if (!node || node.maxRight <= x || outHits.length >= maxCount) return outHits.length;

  if (node.left && node.left.maxRight > x) {
    collectObstacleHits(node.left, x, y1, y2, spans, outHits, maxCount);
    if (outHits.length >= maxCount) return outHits.length;
  }

  const obs = node.obs;
  if (obs.left < x && x < obs.right && obs.top < y2 - 1 && obs.bottom > y1 + 1) {
    const collides = spans.some((span) => {
      if (obs.top >= span.y2 - 1 || obs.bottom <= span.y1 + 1) return false;
      if (obs.kind === 'bar' && obs.ownerId && (obs.ownerId === span.sourceId || obs.ownerId === span.targetId)) {
        return false;
      }
      return true;
    });
    if (collides) {
      outHits.push(obs);
      if (outHits.length >= maxCount) return outHits.length;
    }
  }

  if (obs.left < x && node.right && node.right.maxRight > x) {
    collectObstacleHits(node.right, x, y1, y2, spans, outHits, maxCount);
  }

  return outHits.length;
}

/** Map 0-based gutter track index to a centered offset around the row divider `±ROW_HEIGHT/2`. */
function trackIndexToOffset(track: number): number {
  const maxTracks = Math.max(1, 1 + 2 * ARROW_LANE_MAX_STEPS);
  const slot = track % maxTracks;
  if (slot === 0) return 0;
  const step = Math.ceil(slot / 2) * ARROW_LANE_STAGGER_STEP;
  return slot % 2 === 1 ? step : -step;
}

/**
 * Route multiple dependency arrows in O(n log n) time:
 * - 3-state geometry-driven classification:
 *   - `dx >= 22`: forward Z-shape into the empty left corridor of `toY`
 *   - `0 <= dx < 22`: compact gutter step via row-divider lane
 *   - `dx < 0`: gutter return via row-divider lane
 * - Tight/backward lanes are centered on row dividers (`±ROW_HEIGHT/2`) using left-edge
 *   O(n log n) interval coloring.
 * - Vertical columns (forward turns, gutter exits, gutter entries) are sorted shortest-drop-first
 *   and assigned in O(n log n) via an X-bucketed Y-interval Treap, clamped to `minX`, and
 *   scored against per-row obstacle rects when provided.
 */
export function routeDependencyArrows<T extends DependencyArrowEdge>(
  arrows: T[],
  options?: RouteDependencyArrowsOptions,
): (T & RoutedDependencyArrow)[] {
  if (arrows.length === 0) return [];

  const cornerRadius = options?.cornerRadius ?? ARROW_CORNER_RADIUS;
  const staggerStep = options?.staggerStep ?? ARROW_STAGGER_STEP;
  const minSeparation = staggerStep - 1;
  const globalMinX = options?.minX ?? -Infinity;
  const obstacles = options?.obstacles ?? [];

  let obstacleTree: ObstacleNode | null = null;
  if (obstacles.length > 0) {
    const validObs = obstacles.filter((o) => o.right > o.left && o.bottom > o.top);
    if (validObs.length > 0) {
      validObs.sort((a, b) => a.left - b.left || a.top - b.top);
      obstacleTree = buildObstacleTree(validObs, 0, validObs.length - 1);
    }
  }

  type Kind = 'forward' | 'gutter';
  const kindOf = (a: T): Kind => (a.toX - a.fromX >= ARROW_DIRECT_MIN_GAP ? 'forward' : 'gutter');

  const forwardByTarget = new Map<string, T[]>();
  const gutterArrows: T[] = [];
  for (const arrow of arrows) {
    if (kindOf(arrow) === 'forward') {
      const list = forwardByTarget.get(arrow.targetId);
      if (list) list.push(arrow);
      else forwardByTarget.set(arrow.targetId, [arrow]);
    } else {
      gutterArrows.push(arrow);
    }
  }

  // Forward arrows converging on a target with >= 2 incoming arrows share a target trunk when feasible
  const targetTrunks = new Map<string, T[]>();
  const arrowInTargetTrunk = new Set<T>();
  for (const [targetId, group] of forwardByTarget) {
    if (group.length < 2) continue;
    const minToX = Math.min(...group.map((a) => a.toX));
    const baseX = Math.max(globalMinX, minToX - ENTRY_STUB);
    const minX = Math.max(globalMinX, ...group.map((a) => a.fromX + EXIT_STUB));
    const maxX = Math.max(globalMinX, Math.min(...group.map((a) => a.toX - ENTRY_STUB)));
    if (baseX >= minX && baseX <= maxX) {
      targetTrunks.set(targetId, group);
      for (const arrow of group) arrowInTargetTrunk.add(arrow);
    }
  }

  const forwardBySource = new Map<string, T[]>();
  for (const arrow of arrows) {
    if (kindOf(arrow) === 'forward' && !arrowInTargetTrunk.has(arrow)) {
      const list = forwardBySource.get(arrow.sourceId);
      if (list) list.push(arrow);
      else forwardBySource.set(arrow.sourceId, [arrow]);
    }
  }

  // 1. O(n log n) left-edge interval coloring for row-divider gutter lanes
  const laneKey = (a: T) => `${a.sourceId}|${String(laneDirection(a))}`;
  const gutterUnits = new Map<string, GutterUnit>();
  for (const arrow of gutterArrows) {
    const key = laneKey(arrow);
    const direction = laneDirection(arrow);
    const baseY = arrow.fromY + direction * ARROW_LANE_OFFSET;
    const exitX = Math.max(globalMinX, arrow.fromX + EXIT_STUB);
    const entryX = Math.max(globalMinX, arrow.toX - ENTRY_STUB);
    const x1 = Math.min(exitX, entryX);
    const x2 = Math.max(exitX, entryX);
    let unit = gutterUnits.get(key);
    if (!unit) {
      unit = { key, baseY, direction, sourceId: arrow.sourceId, x1, x2 };
      gutterUnits.set(key, unit);
    } else {
      if (x1 < unit.x1) unit.x1 = x1;
      if (x2 > unit.x2) unit.x2 = x2;
    }
  }

  // Group by row-divider Y so reciprocal A<->B or opposite-side lanes sharing a divider are packed together
  const dividerBuckets = new Map<number, GutterUnit[]>();
  for (const unit of gutterUnits.values()) {
    const bucketKey = Math.round(unit.baseY * 2) / 2;
    let list = dividerBuckets.get(bucketKey);
    if (!list) {
      list = [];
      dividerBuckets.set(bucketKey, list);
    }
    list.push(unit);
  }

  const laneY = new Map<string, number>();
  for (const [dividerY, units] of dividerBuckets) {
    units.sort(
      (a, b) => a.x1 - b.x1 || a.x2 - a.x1 - (b.x2 - b.x1) || b.direction - a.direction || a.key.localeCompare(b.key),
    );

    const activeHeap = new MinHeap<{ endX: number; track: number }>((a, b) => a.endX - b.endX);
    const freeTracks = new MinHeap<number>((a, b) => a - b);
    let nextTrack = 0;

    for (const unit of units) {
      while (activeHeap.size > 0) {
        const top = activeHeap.peek();
        if (!top || top.endX > unit.x1 + MIN_TRACK_OVERLAP) break;
        const popped = activeHeap.pop();
        if (popped) freeTracks.push(popped.track);
      }
      const poppedTrack = freeTracks.pop();
      const track = poppedTrack !== undefined ? poppedTrack : nextTrack++;
      activeHeap.push({ endX: unit.x2, track });
      laneY.set(unit.key, dividerY + trackIndexToOffset(track));
    }
  }

  // 2. Build vertical columns (forward turns, gutter exits, gutter entries)
  const columns = new Map<string, Column>();

  const makeSpanBounds = (spans: VerticalSpan[]) => {
    let y1 = Infinity;
    let y2 = -Infinity;
    for (const s of spans) {
      if (s.y1 < y1) y1 = s.y1;
      if (s.y2 > y2) y2 = s.y2;
    }
    return { y1, y2 };
  };

  for (const [targetId, group] of targetTrunks) {
    const first = group[0];
    if (!first) continue;
    const minToX = Math.min(...group.map((a) => a.toX));
    const baseX = Math.max(globalMinX, minToX - ENTRY_STUB);
    const minX = Math.max(globalMinX, baseX - 5 * staggerStep, ...group.map((a) => a.fromX + 4));
    const maxX = Math.max(minX, Math.min(...group.map((a) => a.toX - ENTRY_STUB)));
    const spans = group.map((a) => ({
      y1: Math.min(a.fromY, a.toY),
      y2: Math.max(a.fromY, a.toY),
      sourceId: a.sourceId,
      targetId: a.targetId,
    }));
    const { y1, y2 } = makeSpanBounds(spans);
    columns.set(`forward-target|${targetId}`, {
      baseX: Math.max(minX, Math.min(maxX, baseX)),
      minX,
      maxX,
      firstSign: -1,
      maxSteps: 5,
      allowTargetCorridor: false,
      y1,
      y2,
      sourceId: first.sourceId,
      targetId,
      spans,
    });
  }

  for (const [sourceId, group] of forwardBySource) {
    const first = group[0];
    if (!first) continue;
    const minToX = Math.min(...group.map((a) => a.toX));
    const fromX = first.fromX;
    const minX = Math.max(globalMinX, fromX + EXIT_STUB);
    const maxX = Math.max(minX, minToX - ENTRY_STUB);
    const baseX = Math.max(minX, Math.min(maxX, fromX + EXIT_STUB));
    const spans = group.map((a) => ({
      y1: Math.min(a.fromY, a.toY),
      y2: Math.max(a.fromY, a.toY),
      sourceId: a.sourceId,
      targetId: a.targetId,
    }));
    const { y1, y2 } = makeSpanBounds(spans);
    columns.set(`forward|${sourceId}`, {
      baseX,
      minX,
      maxX,
      firstSign: 1,
      maxSteps: 5,
      allowTargetCorridor: maxX > baseX + 1,
      y1,
      y2,
      sourceId,
      targetId: group.length === 1 ? first.targetId : '',
      spans,
    });
  }

  const exitBuckets = new Map<string, { baseX: number; minX: number; maxX: number; spans: VerticalSpan[] }>();
  const entryBuckets = new Map<string, { baseX: number; minX: number; maxX: number; spans: VerticalSpan[] }>();

  for (const arrow of gutterArrows) {
    const lY = laneY.get(laneKey(arrow)) ?? arrow.fromY + laneDirection(arrow) * ARROW_LANE_OFFSET;

    const exitKey = `exit|${arrow.sourceId}`;
    const exitBase = Math.max(globalMinX, arrow.fromX + EXIT_STUB);
    let exit = exitBuckets.get(exitKey);
    if (!exit) {
      const minX = Math.max(globalMinX, arrow.fromX + 4);
      const maxX = Math.max(minX, exitBase + 4 * staggerStep);
      exit = { baseX: Math.max(minX, Math.min(maxX, exitBase)), minX, maxX, spans: [] };
      exitBuckets.set(exitKey, exit);
    }
    exit.spans.push({
      y1: Math.min(arrow.fromY, lY),
      y2: Math.max(arrow.fromY, lY),
      sourceId: arrow.sourceId,
      targetId: arrow.targetId,
    });

    const entryKey = `entry|${arrow.targetId}`;
    const entryBase = Math.max(globalMinX, arrow.toX - ENTRY_STUB);
    let entry = entryBuckets.get(entryKey);
    if (!entry) {
      const maxX = entryBase;
      const minX = Math.max(globalMinX, maxX - 5 * staggerStep);
      entry = { baseX: maxX, minX, maxX, spans: [] };
      entryBuckets.set(entryKey, entry);
    }
    entry.spans.push({
      y1: Math.min(lY, arrow.toY),
      y2: Math.max(lY, arrow.toY),
      sourceId: arrow.sourceId,
      targetId: arrow.targetId,
    });
  }

  for (const [key, exit] of exitBuckets) {
    const firstSpan = exit.spans[0];
    if (!firstSpan) continue;
    const { y1, y2 } = makeSpanBounds(exit.spans);
    columns.set(key, {
      ...exit,
      firstSign: 1,
      maxSteps: 4,
      allowTargetCorridor: false,
      y1,
      y2,
      sourceId: firstSpan.sourceId,
      targetId: exit.spans.length === 1 ? firstSpan.targetId : '',
      spans: exit.spans,
    });
  }

  for (const [key, entry] of entryBuckets) {
    const firstSpan = entry.spans[0];
    if (!firstSpan) continue;
    const { y1, y2 } = makeSpanBounds(entry.spans);
    columns.set(key, {
      ...entry,
      firstSign: -1,
      maxSteps: 5,
      allowTargetCorridor: false,
      y1,
      y2,
      sourceId: entry.spans.length === 1 ? firstSpan.sourceId : '',
      targetId: firstSpan.targetId,
      spans: entry.spans,
    });
  }

  // Sort columns shortest-drop-first so shorter drops sit closer to bars and longer drops step outside them
  const columnList = Array.from(columns.entries()).sort(([ka, a], [kb, b]) => {
    const ha = a.y2 - a.y1;
    const hb = b.y2 - b.y1;
    if (Math.abs(ha - hb) > 0.1) return ha - hb;
    if (Math.abs(a.baseX - b.baseX) > 0.1) return a.baseX - b.baseX;
    if (Math.abs(a.y1 - b.y1) > 0.1) return a.y1 - b.y1;
    return ka.localeCompare(kb);
  });

  // 3. O(n log n) column X assignment with Treap collision check + obstacle scoring
  const xBuckets = new Map<number, SpanNode | null>();
  const columnX = new Map<string, number>();
  const columnHasCrossing = new Map<string, boolean>();
  let nodeSeq = 0;

  const bucketOf = (x: number) => Math.floor(x / staggerStep);

  const collidesTrack = (x: number, col: Column): boolean => {
    const b = bucketOf(x);
    for (let db = -1; db <= 1; db++) {
      const root = xBuckets.get(b + db);
      if (root && hasSpanCollision(root, x, col.y1, col.y2, col.sourceId, col.targetId, minSeparation)) {
        return true;
      }
    }
    return false;
  };

  const countObstacles = (x: number, col: Column, cap: number, hitsOut?: ObstacleRect[]): number => {
    if (!obstacleTree) return 0;
    const hits = hitsOut ?? [];
    hits.length = 0;
    return collectObstacleHits(obstacleTree, x, col.y1, col.y2, col.spans, hits, cap);
  };

  const hitBuf: ObstacleRect[] = [];

  for (const [key, col] of columnList) {
    const tried = new Set<number>();
    const candidates: number[] = [];
    const addCand = (raw: number) => {
      const c = Math.max(col.minX, Math.min(col.maxX, raw));
      if (!tried.has(c)) {
        tried.add(c);
        candidates.push(c);
      }
    };

    addCand(col.baseX);

    if (!obstacleTree) {
      // Fast path without obstacles: pick first track-free slot
      let chosen = col.baseX;
      if (collidesTrack(col.baseX, col)) {
        let found = false;
        for (let step = 1; step <= col.maxSteps && !found; step++) {
          for (const sign of [col.firstSign, -col.firstSign]) {
            const cand = Math.max(col.minX, Math.min(col.maxX, col.baseX + sign * step * staggerStep));
            if (tried.has(cand)) continue;
            tried.add(cand);
            if (!collidesTrack(cand, col)) {
              chosen = cand;
              found = true;
              break;
            }
          }
        }
        if (!found && col.maxX - col.minX < 2 * staggerStep) {
          const span = Math.ceil(col.maxX - col.minX);
          for (let delta = 1; delta <= span; delta++) {
            for (const cand of [col.baseX + delta, col.baseX - delta]) {
              if (cand >= col.minX && cand <= col.maxX && !tried.has(cand)) {
                tried.add(cand);
                if (!collidesTrack(cand, col)) {
                  chosen = cand;
                  found = true;
                  break;
                }
              }
            }
            if (found) break;
          }
        }
      }
      columnX.set(key, chosen);
      columnHasCrossing.set(key, false);
    } else {
      // Obstacle-aware path: evaluate baseX, empty left corridor of toY, staggered slots, and obstacle gaps
      if (col.allowTargetCorridor) {
        addCand(col.maxX);
        addCand(col.maxX - staggerStep);
      }
      for (let step = 1; step <= col.maxSteps; step++) {
        for (const sign of [col.firstSign, -col.firstSign]) {
          addCand(col.baseX + sign * step * staggerStep);
        }
      }
      // Also probe edges of obstacles hitting baseX
      countObstacles(col.baseX, col, 8, hitBuf);
      for (const obs of hitBuf) {
        addCand(obs.left - 4);
        addCand(obs.right + 4);
      }

      let bestCand = candidates[0] ?? col.baseX;
      let bestHits = Infinity;

      for (const cand of candidates) {
        if (collidesTrack(cand, col)) continue;
        const hits = countObstacles(cand, col, bestHits);
        if (hits < bestHits) {
          bestHits = hits;
          bestCand = cand;
          if (hits === 0) break;
        }
      }

      if (bestHits === Infinity) {
        // Every candidate had a track collision; fall back to lowest-obstacle candidate
        bestCand = col.baseX;
        bestHits = countObstacles(col.baseX, col, 64);
        for (const cand of candidates) {
          const hits = countObstacles(cand, col, bestHits);
          if (hits < bestHits) {
            bestHits = hits;
            bestCand = cand;
            if (hits === 0) break;
          }
        }
      }

      columnX.set(key, bestCand);
      columnHasCrossing.set(key, bestHits > 0);
    }

    const chosenX = columnX.get(key) ?? col.baseX;
    const b = bucketOf(chosenX);
    const priority = (++nodeSeq * 2654435761) >>> 0;
    const placedSpan: PlacedSpan = {
      x: chosenX,
      y1: col.y1,
      y2: col.y2,
      sourceId: col.sourceId,
      targetId: col.targetId,
    };
    xBuckets.set(b, insertSpanNode(xBuckets.get(b) ?? null, placedSpan, priority));
  }

  // 4. Build final SVG paths
  return arrows.map((arrow) => {
    const kind = kindOf(arrow);
    let midXOffset = 0;
    let laneYOffset = 0;
    let hasObstacleCrossing = false;
    let pathOptions: ArrowPathOptions = { cornerRadius, minX: globalMinX };

    if (kind === 'forward') {
      const targetKey = `forward-target|${arrow.targetId}`;
      const sourceKey = `forward|${arrow.sourceId}`;
      const colKey = columnX.has(targetKey) ? targetKey : sourceKey;
      const turnX = columnX.get(colKey) ?? Math.max(globalMinX, defaultTurnX(arrow));
      midXOffset = turnX - defaultTurnX(arrow);
      hasObstacleCrossing = columnHasCrossing.get(colKey) ?? false;
      pathOptions = { cornerRadius, minX: globalMinX, turnX };
    } else {
      const key = laneKey(arrow);
      const unit = gutterUnits.get(key);
      const baseY = unit?.baseY ?? arrow.fromY + laneDirection(arrow) * ARROW_LANE_OFFSET;
      const y = laneY.get(key) ?? baseY;
      const exitKey = `exit|${arrow.sourceId}`;
      const entryKey = `entry|${arrow.targetId}`;
      const exitX = columnX.get(exitKey) ?? Math.max(globalMinX, arrow.fromX + EXIT_STUB);
      const entryX = columnX.get(entryKey) ?? Math.max(globalMinX, arrow.toX - ENTRY_STUB);
      laneYOffset = y - baseY;
      midXOffset = exitX - (arrow.fromX + EXIT_STUB);
      hasObstacleCrossing = (columnHasCrossing.get(exitKey) ?? false) || (columnHasCrossing.get(entryKey) ?? false);
      pathOptions = { cornerRadius, minX: globalMinX, exitX, entryX, laneY: y };
    }

    return {
      ...arrow,
      path: buildArrowPath(arrow, pathOptions),
      midXOffset,
      laneYOffset,
      ...(hasObstacleCrossing ? { hasObstacleCrossing: true } : {}),
    };
  });
}

export interface DependencyEdge {
  /** Id of the task whose bar the arrow leaves — a collapsed ancestor when the real source is hidden */
  sourceId: string;
  /** Id of the task whose bar the arrow enters — a collapsed ancestor when the real target is hidden */
  targetId: string;
  /** The task-level dependencies this arrow stands for (more than one when several roll up together) */
  members: Array<{ sourceId: string; targetId: string }>;
  /** True when any member involves a cross-project task */
  crossProject: boolean;
}

/**
 * Turn the union of `task.blocks` and `task.blockedBy` relations (matching `computeDepViolations`)
 * into the edges to draw. A relation with a hidden end (under a collapsed parent) attaches to
 * the collapsed ancestor's bar instead; relations that end up on a single bar are dropped,
 * relations landing on the same directed pair `(sourceId, targetId)` are merged, and reciprocal
 * rolled-up `A->B` / `B->A` edges remain separate directed edges.
 */
export function resolveDependencyEdges(
  tasks: Task[],
  hiddenInto: ReadonlyMap<string, string> = new Map(),
): DependencyEdge[] {
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const edges = new Map<string, DependencyEdge>();

  const recordRelation = (blocker: Task, blocked: Task) => {
    const sourceId = hiddenInto.get(blocker.id) ?? blocker.id;
    const targetId = hiddenInto.get(blocked.id) ?? blocked.id;
    if (sourceId === targetId) return;

    const key = `${sourceId}->${targetId}`;
    let edge = edges.get(key);
    if (!edge) {
      edge = { sourceId, targetId, members: [], crossProject: false };
      edges.set(key, edge);
    }
    if (!edge.members.some((m) => m.sourceId === blocker.id && m.targetId === blocked.id)) {
      edge.members.push({ sourceId: blocker.id, targetId: blocked.id });
    }
    if (
      blocker.isExternal ||
      blocked.isExternal ||
      (blocker.projectId && blocked.projectId && blocker.projectId !== blocked.projectId)
    ) {
      edge.crossProject = true;
    }
  };

  for (const task of tasks) {
    for (const blockedId of task.blocks) {
      const blocked = taskById.get(blockedId);
      if (!blocked) continue;
      recordRelation(task, blocked);
    }
    for (const blockerId of task.blockedBy) {
      const blocker = taskById.get(blockerId);
      if (!blocker) continue;
      recordRelation(blocker, task);
    }
  }

  return [...edges.values()];
}
