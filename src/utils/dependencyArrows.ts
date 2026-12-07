import type { Task } from '@/types';
import { BAR_HEIGHT, ROW_HEIGHT } from './ganttLayout';

/** Horizontal run leaving a source bar and entering a target bar */
export const ARROW_STUB = 12;

/**
 * Smallest horizontal gap that fits a direct approach with room for an arrowhead.
 * Below this, the turn is pushed up against the target instead, and below a single
 * stub there is no room to enter the target directly so it loops around through a lane.
 */
export const ARROW_DIRECT_MIN_GAP = 2 * ARROW_STUB;

/** Free space between a source bar and the lane of a backwards dependency, in px. Clears the bar's highlight ring. */
export const ARROW_LANE_CLEARANCE = 6;

/**
 * Vertical offset of the lane a backwards dependency travels along: just clear of the
 * source bar, so it sits inside the gap next to it rather than across a neighbouring row.
 */
export const ARROW_LANE_OFFSET = BAR_HEIGHT / 2 + ARROW_LANE_CLEARANCE;

/** Default corner radius for rounded elbows in px */
export const ARROW_CORNER_RADIUS = 6;

/** Offset step for staggering unrelated overlapping vertical tracks in px */
export const ARROW_STAGGER_STEP = 6;

/** Offset step for staggering unrelated overlapping lanes (horizontal tracks) in px; tighter than the column step to fit the row gap */
export const ARROW_LANE_STAGGER_STEP = 4;

/**
 * Free space kept between the outermost staggered lane and the next row's bar, in px. It does not
 * budget for that bar's highlight ring (3px) or half a selected stroke, so a third stacked lane can run
 * under a highlighted neighbour's ring. Arrows paint beneath bars, so that only tucks the line away for
 * a few px, and it needs three overlapping lanes plus a highlighted neighbour. Raising this to 4 would cap
 * lanes at two tracks, which costs more than the edge case.
 */
const ARROW_LANE_EDGE_MARGIN = 2;

/**
 * How many times a lane may be staggered away from the bar: the farthest track must still
 * stop short of the neighbouring row's bar, which starts `ROW_HEIGHT - BAR_HEIGHT / 2` away.
 */
export const ARROW_LANE_MAX_STEPS = Math.floor(
  (ROW_HEIGHT - BAR_HEIGHT / 2 - ARROW_LANE_EDGE_MARGIN - ARROW_LANE_OFFSET) / ARROW_LANE_STAGGER_STEP,
);

/** Radius of the arc a vertical run uses to hop over a horizontal run of another arrow, in px */
export const ARROW_HOP_RADIUS = 4;

/** Free space kept between a hop and the end of its straight run (a corner or another hop), in px */
const HOP_MARGIN = 1;

/** A horizontal run must extend this far past a vertical run on both sides for it to count as a crossing */
const CROSS_EPS = 1;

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
  /** Absolute x of a forward arrow's vertical run. Defaults to the turn nearest the source bar. */
  turnX?: number;
  /** Absolute x where a continuing forward arrow branches early into a row-gap lane */
  splitX?: number;
  /** Absolute x of a backwards arrow's drop from the source bar to its lane */
  exitX?: number;
  /** Absolute x of a backwards arrow's run from its lane up/down into the target row */
  entryX?: number;
  /** Absolute y of a horizontal row-gap lane (backwards or split forward arrow) */
  laneY?: number;
  /** Crossing points on this arrow's vertical runs that it should hop over (see `findHops`) */
  hops?: Point[];
}

export interface DependencyArrowEdge extends ArrowEndpoints {
  sourceId: string;
  targetId: string;
  [key: string]: unknown;
}

export interface RoutedDependencyArrow extends DependencyArrowEdge {
  path: string;
  /** How far the arrow's vertical run was moved from its own default column (exit column for backwards arrows) */
  midXOffset: number;
  /** How far the arrow's lane was moved from its default, away from the source bar */
  laneYOffset: number;
  /** Schematic merge/branch junctions this arrow participates in */
  junctions?: Point[];
}

export interface ArrowJunction {
  x: number;
  y: number;
  /** Indices of the routes/arrows participating in this junction */
  arrowIndices: number[];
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
      x = nums[2];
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
  const headPath = `M ${baseX} ${round(toY - ARROWHEAD_HALF_H)} L ${tipX} ${round(toY)} L ${baseX} ${round(toY + ARROWHEAD_HALF_H)} Z`;

  const match = path.match(/^(.*\S)\s+H\s+(-?[\d.]+)$/);
  if (!match) {
    return { stemPath: path, headPath };
  }
  const prefix = match[1];
  const prevX = getLastXBeforeFinalH(prefix);
  const stemEndX = round(tipX - 4);
  if (prevX !== null && stemEndX <= prevX + 0.1) {
    return { stemPath: prefix, headPath };
  }
  return { stemPath: `${prefix} H ${stemEndX}`, headPath };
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
        ? ` (${arrow.conflictCount} ${arrow.conflictCount === 1 ? 'conflict' : 'conflicts'})`
        : '';
    return `${members.length} dependencies${conflictSuffix}${crossSuffix}: ${arrow.sourceId} → ${arrow.targetId}`;
  }
  const m = members[0];
  const conflictSuffix = arrow.violated ? ' (conflict)' : '';
  return `${m.sourceId} blocks ${m.targetId}${conflictSuffix}${crossSuffix}`;
}

/** Drop repeated points and the middle points of collinear runs */
function simplifyWaypoints(points: Point[]): Point[] {
  const pts: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = pts[pts.length - 1];
    const curr = points[i];
    if (Math.abs(curr.x - prev.x) < 0.05 && Math.abs(curr.y - prev.y) < 0.05) {
      continue;
    }
    pts.push(curr);
  }

  const simplified: Point[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (i === 0 || i === pts.length - 1) {
      simplified.push(pts[i]);
      continue;
    }
    const prev = simplified[simplified.length - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const isCollinearX = Math.abs(prev.x - curr.x) < 0.05 && Math.abs(curr.x - next.x) < 0.05;
    const isCollinearY = Math.abs(prev.y - curr.y) < 0.05 && Math.abs(curr.y - next.y) < 0.05;
    if (!isCollinearX && !isCollinearY) {
      simplified.push(curr);
    }
  }
  return simplified;
}

/**
 * Emit a vertical run from `y0` to `y1` at `x`, hopping to the right over each y in `hopYs`.
 * Hops that would touch either end of the run (where a rounded corner starts) are dropped, and
 * hops closer than a hop's own width are merged into one taller arc so arcs never overlap.
 */
function verticalWithHops(x: number, y0: number, y1: number, hopYs: number[]): string[] {
  const dir = y1 > y0 ? 1 : -1;
  const lo = Math.min(y0, y1);
  const hi = Math.max(y0, y1);
  const r = ARROW_HOP_RADIUS;
  const fits = hopYs.filter((y) => y - r >= lo + HOP_MARGIN && y + r <= hi - HOP_MARGIN).sort((a, b) => dir * (a - b));

  const clusters: { first: number; last: number }[] = [];
  for (const y of fits) {
    const current = clusters[clusters.length - 1];
    if (current && dir * (y - current.last) < 2 * r + 2) current.last = y;
    else clusters.push({ first: y, last: y });
  }

  const parts: string[] = [];
  for (const { first, last } of clusters) {
    const ry = Math.abs(last - first) / 2 + r;
    // Hopping right: top-to-bottom is clockwise on screen (sweep 1), bottom-to-top is not (sweep 0)
    parts.push(`V ${round(first - dir * r)}`);
    parts.push(`A ${round(r)} ${round(ry)} 0 0 ${dir > 0 ? 1 : 0} ${round(x)} ${round(last + dir * r)}`);
  }
  parts.push(`V ${round(y1)}`);
  return parts;
}

/**
 * Build an SVG path with rounded 90-degree elbows between an orthogonal sequence of points.
 * Corner radii are clamped dynamically so adjacent corners on short segments never
 * collide, invert, or overshoot. Each point in `hops` that lies on a vertical run makes that
 * run arc over it, so it reads as passing over rather than joining the line it crosses.
 */
export function buildRoundedPath(points: Point[], maxRadius = ARROW_CORNER_RADIUS, hops: Point[] = []): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${round(points[0].x)} ${round(points[0].y)}`;

  const simplified = simplifyWaypoints(points);

  const vertical = (x: number, y0: number, y1: number) =>
    verticalWithHops(
      x,
      y0,
      y1,
      hops.filter((h) => Math.abs(h.x - x) < 0.05).map((h) => h.y),
    );

  if (simplified.length <= 1) {
    return `M ${round(points[0].x)} ${round(points[0].y)}`;
  }
  if (simplified.length === 2) {
    if (Math.abs(simplified[0].y - simplified[1].y) < 0.05) {
      return `M ${round(simplified[0].x)} ${round(simplified[0].y)} H ${round(simplified[1].x)}`;
    }
    if (Math.abs(simplified[0].x - simplified[1].x) < 0.05) {
      return [
        `M ${round(simplified[0].x)} ${round(simplified[0].y)}`,
        ...vertical(simplified[0].x, simplified[0].y, simplified[1].y),
      ].join(' ');
    }
    return `M ${round(simplified[0].x)} ${round(simplified[0].y)} L ${round(simplified[1].x)} ${round(simplified[1].y)}`;
  }

  // Compute segment lengths
  const segLens: number[] = [];
  for (let i = 0; i < simplified.length - 1; i++) {
    const dx = simplified[i + 1].x - simplified[i].x;
    const dy = simplified[i + 1].y - simplified[i].y;
    segLens.push(Math.hypot(dx, dy));
  }

  // Clamped corner radius for each interior vertex i (from 1 to simplified.length - 2).
  // Each segment j can have at most segLens[j] total radius consumed by its two endpoints.
  // By capping radius at vertex i to <= segLens[i-1] / 2 and <= segLens[i] / 2,
  // the sum of radii along segment j is at most segLens[j]/2 + segLens[j]/2 = segLens[j].
  const n = simplified.length;
  const radii: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    const inLen = segLens[i - 1];
    const outLen = segLens[i];
    const r = Math.max(0, Math.min(maxRadius, inLen / 2, outLen / 2));
    radii.push(r);
  }

  // Build the SVG path commands
  const parts: string[] = [`M ${round(simplified[0].x)} ${round(simplified[0].y)}`];
  let curX = simplified[0].x;
  let curY = simplified[0].y;

  for (let i = 1; i < n - 1; i++) {
    const prev = simplified[i - 1];
    const vertex = simplified[i];
    const next = simplified[i + 1];
    const r = radii[i - 1];

    const inDx = vertex.x - prev.x;
    const inDy = vertex.y - prev.y;
    const inLen = segLens[i - 1];
    const inUx = inDx / inLen;
    const inUy = inDy / inLen;

    const outDx = next.x - vertex.x;
    const outDy = next.y - vertex.y;
    const outLen = segLens[i];
    const outUx = outDx / outLen;
    const outUy = outDy / outLen;

    if (r > 0.05) {
      const startX = vertex.x - r * inUx;
      const startY = vertex.y - r * inUy;
      const endX = vertex.x + r * outUx;
      const endY = vertex.y + r * outUy;

      if (Math.abs(curX - startX) > 0.05 || Math.abs(curY - startY) > 0.05) {
        if (Math.abs(curY - startY) < 0.05) {
          parts.push(`H ${round(startX)}`);
        } else if (Math.abs(curX - startX) < 0.05) {
          parts.push(...vertical(curX, curY, startY));
        } else {
          parts.push(`L ${round(startX)} ${round(startY)}`);
        }
      }

      parts.push(`Q ${round(vertex.x)} ${round(vertex.y)}, ${round(endX)} ${round(endY)}`);
      curX = endX;
      curY = endY;
    } else {
      if (Math.abs(curY - vertex.y) < 0.05) {
        parts.push(`H ${round(vertex.x)}`);
      } else if (Math.abs(curX - vertex.x) < 0.05) {
        parts.push(...vertical(curX, curY, vertex.y));
      } else {
        parts.push(`L ${round(vertex.x)} ${round(vertex.y)}`);
      }
      curX = vertex.x;
      curY = vertex.y;
    }
  }

  // Final segment to end point
  const dest = simplified[n - 1];
  if (Math.abs(curX - dest.x) > 0.05 || Math.abs(curY - dest.y) > 0.05) {
    if (Math.abs(curY - dest.y) < 0.05) {
      parts.push(`H ${round(dest.x)}`);
    } else if (Math.abs(curX - dest.x) < 0.05) {
      parts.push(...vertical(curX, curY, dest.y));
    } else {
      parts.push(`L ${round(dest.x)} ${round(dest.y)}`);
    }
  }

  return parts.join(' ');
}

/**
 * Orthogonal waypoints of a finish-to-start connector between two task bars.
 *
 * Forward arrows turn close to the source bar (`fromX + ARROW_STUB`) so vertical drops
 * stay near bars instead of cutting across unrelated tasks in the middle of the chart.
 * Explicit `turnX` / `exitX` / `entryX` / `laneY` options (assigned by `routeDependencyArrows`)
 * are used as given, never recomputed.
 */
export function arrowWaypoints({ fromX, fromY, toX, toY }: ArrowEndpoints, options?: ArrowPathOptions): Point[] {
  const dx = toX - fromX;
  const sameRow = Math.abs(toY - fromY) < 0.05;

  if (dx >= ARROW_STUB) {
    if (options?.splitX !== undefined && options?.laneY !== undefined) {
      const turnX = options.turnX ?? (sameRow ? toX - ARROW_STUB : defaultTurnX({ fromX, toX }));
      return [
        { x: fromX, y: fromY },
        { x: options.splitX, y: fromY },
        { x: options.splitX, y: options.laneY },
        { x: turnX, y: options.laneY },
        { x: turnX, y: toY },
        { x: toX, y: toY },
      ];
    }
    if (sameRow) {
      return [
        { x: fromX, y: fromY },
        { x: toX, y: toY },
      ];
    }
    const turnX = options?.turnX ?? defaultTurnX({ fromX, toX });
    return [
      { x: fromX, y: fromY },
      { x: turnX, y: fromY },
      { x: turnX, y: toY },
      { x: toX, y: toY },
    ];
  }

  // Backwards or tight forward overlap: route around through the lane beside the source row
  const laneY = options?.laneY ?? fromY + laneDirection({ fromY, toY }) * ARROW_LANE_OFFSET;
  const exitX = options?.exitX ?? fromX + ARROW_STUB;
  const entryX = options?.entryX ?? toX - ARROW_STUB;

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
  return buildRoundedPath(arrowWaypoints(endpoints, options), cornerRadius, options?.hops);
}

function shareIncidentDirection(dirsA: Set<string>, dirsB: Set<string>): boolean {
  for (const d of dirsA) {
    if (dirsB.has(d)) return true;
  }
  return false;
}

function getIncidentDirections(pts: Point[], x: number, y: number): Set<'left' | 'right' | 'up' | 'down'> {
  const dirs = new Set<'left' | 'right' | 'up' | 'down'>();
  for (let i = 1; i < pts.length; i++) {
    const p1 = pts[i - 1];
    const p2 = pts[i];
    const isHorizontal = Math.abs(p1.y - p2.y) < 0.1 && Math.abs(p1.x - p2.x) >= 0.1;
    const isVertical = Math.abs(p1.x - p2.x) < 0.1 && Math.abs(p1.y - p2.y) >= 0.1;

    if (isHorizontal && Math.abs(p1.y - y) < 0.1) {
      const minX = Math.min(p1.x, p2.x);
      const maxX = Math.max(p1.x, p2.x);
      if (minX < x - 0.1 && x <= maxX + 0.1) {
        dirs.add('left');
      }
      if (minX - 0.1 <= x && x < maxX - 0.1) {
        dirs.add('right');
      }
    } else if (isVertical && Math.abs(p1.x - x) < 0.1) {
      const minY = Math.min(p1.y, p2.y);
      const maxY = Math.max(p1.y, p2.y);
      if (minY < y - 0.1 && y <= maxY + 0.1) {
        dirs.add('up');
      }
      if (minY - 0.1 <= y && y < maxY - 0.1) {
        dirs.add('down');
      }
    }
  }
  return dirs;
}

interface InternalJunction extends ArrowJunction {
  dirs: Set<'left' | 'right' | 'up' | 'down'>;
  routeDirs: Map<number, Set<'left' | 'right' | 'up' | 'down'>>;
}

function analyzeJunctions(
  routes: Point[][],
  edges: Array<{ sourceId: string; targetId: string }>,
  alreadySimplified = false,
): { simplified: Point[][]; junctions: InternalJunction[] } {
  const simplified = alreadySimplified ? routes : routes.map((pts) => (pts.length > 0 ? simplifyWaypoints(pts) : []));

  const candidateKeys = new Set<string>();
  const candidates: Point[] = [];

  const addCandidate = (x: number, y: number) => {
    const rx = round(x);
    const ry = round(y);
    const key = `${rx}|${ry}`;
    if (!candidateKeys.has(key)) {
      candidateKeys.add(key);
      candidates.push({ x: rx, y: ry });
    }
  };

  // Only waypoints are candidates since connected routes must share an incident direction
  // (which requires a turn or endpoint at (x, y) for at least one route).
  for (const pts of simplified) {
    for (const p of pts) {
      addCandidate(p.x, p.y);
    }
  }

  const junctions: InternalJunction[] = [];

  for (const cand of candidates) {
    const { x, y } = cand;
    const activeRouteDirs = new Map<number, Set<'left' | 'right' | 'up' | 'down'>>();

    for (let r = 0; r < simplified.length; r++) {
      const dirs = getIncidentDirections(simplified[r], x, y);
      if (dirs.size > 0) {
        activeRouteDirs.set(r, dirs);
      }
    }

    const activeRoutes = Array.from(activeRouteDirs.keys());
    if (activeRoutes.length < 2) continue;

    // Group active routes into connected components where edges share sourceId or targetId
    // AND share at least one incident direction at (x, y).
    const visited = new Set<number>();
    for (const r of activeRoutes) {
      if (visited.has(r)) continue;

      const comp: number[] = [];
      const queue = [r];
      visited.add(r);

      while (queue.length > 0) {
        const curr = queue.shift()!;
        comp.push(curr);
        const dirsCurr = activeRouteDirs.get(curr)!;
        const edgeCurr = edges[curr];

        for (const other of activeRoutes) {
          if (!visited.has(other)) {
            const edgeOther = edges[other];
            const dirsOther = activeRouteDirs.get(other)!;
            const sharesEnd =
              edgeCurr &&
              edgeOther &&
              (edgeCurr.sourceId === edgeOther.sourceId || edgeCurr.targetId === edgeOther.targetId);
            if (sharesEnd && shareIncidentDirection(dirsCurr, dirsOther)) {
              visited.add(other);
              queue.push(other);
            }
          }
        }
      }

      if (comp.length < 2) continue;

      const compDirs = new Set<'left' | 'right' | 'up' | 'down'>();
      const routeDirs = new Map<number, Set<'left' | 'right' | 'up' | 'down'>>();
      for (const u of comp) {
        const dirs = activeRouteDirs.get(u);
        if (dirs) {
          routeDirs.set(u, dirs);
          for (const d of dirs) compDirs.add(d);
        }
      }

      if (compDirs.size >= 3) {
        junctions.push({
          x,
          y,
          arrowIndices: comp,
          dirs: compDirs,
          routeDirs,
        });
      }
    }
  }

  return { simplified, junctions };
}

/**
 * Compute merge/branch junction points (where 3+ orthogonal line segments meet at a shared
 * trunk point (x, y) across participating arrows that share a source or destination and
 * share an incident direction at (x, y)).
 * Pure 2-segment elbows/corners of an arrow and unrelated crossings do not emit junctions.
 */
export function findJunctions(
  routes: Point[][],
  edges: Array<{ sourceId: string; targetId: string }>,
): ArrowJunction[] {
  return analyzeJunctions(routes, edges).junctions.map(({ x, y, arrowIndices }) => ({ x, y, arrowIndices }));
}

function findHopsInternal(simplified: Point[][], junctions: ArrowJunction[], hasEdges: boolean): Point[][] {
  const horizontals = simplified.map((pts) => {
    const runs: { y: number; xMin: number; xMax: number }[] = [];
    for (let i = 1; i < pts.length; i++) {
      if (Math.abs(pts[i].y - pts[i - 1].y) < 0.05 && Math.abs(pts[i].x - pts[i - 1].x) >= 0.05) {
        runs.push({ y: pts[i].y, xMin: Math.min(pts[i].x, pts[i - 1].x), xMax: Math.max(pts[i].x, pts[i - 1].x) });
      }
    }
    return runs;
  });

  return simplified.map((pts, a) => {
    const found = new Map<string, Point>();
    for (let i = 1; i < pts.length; i++) {
      const x = pts[i].x;
      if (Math.abs(x - pts[i - 1].x) >= 0.05) continue;
      const yMin = Math.min(pts[i].y, pts[i - 1].y);
      const yMax = Math.max(pts[i].y, pts[i - 1].y);
      for (let b = 0; b < horizontals.length; b++) {
        if (b === a) continue;
        for (const h of horizontals[b]) {
          if (h.xMin + CROSS_EPS < x && x < h.xMax - CROSS_EPS && yMin < h.y && h.y < yMax) {
            if (hasEdges) {
              const rx = round(x);
              const ry = round(h.y);
              const isSameJunction = junctions.some(
                (j) =>
                  Math.abs(j.x - rx) < 0.1 &&
                  Math.abs(j.y - ry) < 0.1 &&
                  j.arrowIndices.includes(a) &&
                  j.arrowIndices.includes(b),
              );
              if (isSameJunction) {
                continue;
              }
            }
            found.set(`${round(x)}|${round(h.y)}`, { x, y: h.y });
          }
        }
      }
    }
    return Array.from(found.values());
  });
}

/**
 * Crossings where the vertical runs of each route pass over a horizontal run of a different
 * route. A horizontal run only counts when the vertical run is strictly inside it, so a branch
 * leaving a shared trunk, or arrows merging at one column, meet without a hop.
 *
 * When edge metadata is provided, vertical runs only suppress hops over horizontal runs
 * when both arrows participate in the same physically connected junction component at (x, y).
 *
 * Returns, per route, the points on its vertical runs to hop over (deduplicated by position).
 */
export function findHops(routes: Point[][], edges?: Array<{ sourceId: string; targetId: string }>): Point[][] {
  const simplified = routes.map((pts) => (pts.length > 0 ? simplifyWaypoints(pts) : []));
  const junctions = edges ? analyzeJunctions(simplified, edges, true).junctions : [];
  return findHopsInternal(simplified, junctions, Boolean(edges));
}

/**
 * Column a forward arrow turns at. With room to spare it hugs the source bar; between one
 * and two stubs of gap it sits a full stub short of the target to leave room for the arrowhead.
 */
function defaultTurnX({ fromX, toX }: { fromX: number; toX: number }): number {
  return toX - fromX >= ARROW_DIRECT_MIN_GAP ? fromX + ARROW_STUB : toX - ARROW_STUB;
}

/** -1 when a backwards arrow's lane runs above its source bar, +1 when below */
function laneDirection({ fromY, toY }: { fromY: number; toY: number }): 1 | -1 {
  return toY < fromY ? -1 : 1;
}

/** A vertical run of an arrow, tagged with the endpoints that allow it to merge with others */
interface VerticalSpan {
  y1: number;
  y2: number;
  sourceId: string;
  targetId: string;
}

/** A vertical run already fixed at its final x */
interface PlacedSpan extends VerticalSpan {
  x: number;
}

/**
 * A set of vertical runs that must share one x (one source's exit trunk, one target's entry
 * column) and is therefore shifted as a single unit when it collides with unrelated arrows.
 */
interface Column {
  baseX: number;
  /** Candidate x values (after shifting) are clamped into [minX, maxX] */
  minX: number;
  maxX: number;
  /** Which way to try shifting first */
  firstSign: 1 | -1;
  maxSteps: number;
  spans: VerticalSpan[];
}

/** A horizontal lane of a backwards arrow, shared by every backwards arrow of one source and side */
interface Lane {
  baseY: number;
  /** +1 below the source bar, -1 above; staggering only ever moves away from the bar */
  direction: 1 | -1;
  sourceId: string;
  /** One x-extent per arrow, tagged with its target */
  spans: { x1: number; x2: number; targetId: string }[];
}

const overlapLength = (a1: number, a2: number, b1: number, b2: number) => Math.min(a2, b2) - Math.max(a1, b1);

/** Overlap needed (in px) before two runs count as the same track */
const MIN_TRACK_OVERLAP = 2;

/** Arrows from one source, or into one target, are allowed to share a track exactly */
const mayShareTrack = (a: { sourceId: string; targetId: string }, b: { sourceId: string; targetId: string }) =>
  a.sourceId === b.sourceId || a.targetId === b.targetId;

/**
 * Route multiple dependency arrows:
 * - Forward arrows converging on the same target share one vertical trunk near the target; when a
 *   target has fewer than 2 incoming forward arrows or a shared column is infeasible, arrows stay
 *   with their source trunk (the tightest turn in the group).
 * - Backwards arrows from the same source share one exit column and one lane per side; backwards
 *   arrows into the same target share one entry column.
 * - Any two vertical runs, forward or backwards, that overlap on the same column are staggered
 *   unless they share a `sourceId` or a `targetId`. Candidates are tested against the final x of
 *   every run already placed, and clamping happens before the test.
 * - Overlapping backwards lanes are staggered away from the source bar.
 */
export function routeDependencyArrows<T extends DependencyArrowEdge>(
  arrows: T[],
  options?: { cornerRadius?: number; staggerStep?: number },
): (T & RoutedDependencyArrow)[] {
  const cornerRadius = options?.cornerRadius ?? ARROW_CORNER_RADIUS;
  const staggerStep = options?.staggerStep ?? ARROW_STAGGER_STEP;
  /** Tracks closer than this (px) read as one line */
  const minSeparation = staggerStep - 1;
  const minLaneSeparation = ARROW_LANE_STAGGER_STEP - 1;

  type Kind = 'straight' | 'forward' | 'backward';
  const kindOf = (a: T): Kind => {
    const dx = a.toX - a.fromX;
    const sameRow = Math.abs(a.toY - a.fromY) < 0.05;
    if (sameRow && dx >= 0) return 'straight';
    if (dx >= ARROW_STUB && !sameRow) return 'forward';
    return 'backward';
  };

  const forwardByTarget = new Map<string, T[]>();
  const backward: T[] = [];
  for (const arrow of arrows) {
    const kind = kindOf(arrow);
    if (kind === 'forward') {
      const list = forwardByTarget.get(arrow.targetId);
      if (list) list.push(arrow);
      else forwardByTarget.set(arrow.targetId, [arrow]);
    } else if (kind === 'backward') {
      backward.push(arrow);
    }
  }

  // Precedence rule: when a target has 2 or more incoming forward arrows and a shared column
  // is feasible, those arrows share a target trunk. Otherwise an arrow stays with its source trunk.
  const targetTrunks = new Map<string, T[]>();
  const arrowInTargetTrunk = new Set<T>();

  for (const [targetId, group] of forwardByTarget) {
    if (group.length < 2) continue;

    const minToX = Math.min(...group.map((a) => a.toX));
    const baseX = minToX - ARROW_STUB;
    const minX = Math.max(...group.map((a) => a.fromX + ARROW_STUB));
    const maxX = Math.min(...group.map((a) => a.toX - 8));

    // Feasibility: every member's constraints must be satisfied (clear of source bar, short of target)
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

  // 1. Lanes: one per source and side, staggered away from the source bar
  const laneKey = (a: T) => `${a.sourceId}|${laneDirection(a)}`;
  const lanes = new Map<string, Lane>();
  for (const arrow of backward) {
    const key = laneKey(arrow);
    const direction = laneDirection(arrow);
    let lane = lanes.get(key);
    if (!lane) {
      lane = { baseY: arrow.fromY + direction * ARROW_LANE_OFFSET, direction, sourceId: arrow.sourceId, spans: [] };
      lanes.set(key, lane);
    }
    const exitX = arrow.fromX + ARROW_STUB;
    const entryX = arrow.toX - ARROW_STUB;
    lane.spans.push({ x1: Math.min(exitX, entryX), x2: Math.max(exitX, entryX), targetId: arrow.targetId });
  }

  const laneList = Array.from(lanes.entries()).sort(([ka, a], [kb, b]) => {
    if (Math.abs(a.baseY - b.baseY) > 0.1) return a.baseY - b.baseY;
    const minXa = Math.min(...a.spans.map((s) => s.x1));
    const minXb = Math.min(...b.spans.map((s) => s.x1));
    if (minXa !== minXb) return minXa - minXb;
    return ka.localeCompare(kb);
  });

  const placedLanes: { y: number; x1: number; x2: number; sourceId: string; targetId: string }[] = [];
  const laneY = new Map<string, number>();
  for (const [key, lane] of laneList) {
    const collides = (y: number) =>
      lane.spans.some((span) =>
        placedLanes.some(
          (p) =>
            !mayShareTrack(p, { sourceId: lane.sourceId, targetId: span.targetId }) &&
            Math.abs(p.y - y) < minLaneSeparation &&
            overlapLength(span.x1, span.x2, p.x1, p.x2) > MIN_TRACK_OVERLAP,
        ),
      );
    let chosen = lane.baseY;
    for (let step = 0; step <= ARROW_LANE_MAX_STEPS; step++) {
      const candidate = lane.baseY + lane.direction * step * ARROW_LANE_STAGGER_STEP;
      if (!collides(candidate)) {
        chosen = candidate;
        break;
      }
    }
    laneY.set(key, chosen);
    for (const span of lane.spans) {
      placedLanes.push({ y: chosen, ...span, sourceId: lane.sourceId });
    }
  }

  // 2. Vertical columns for forward turns, backwards exits and backwards entries share one system
  const columns = new Map<string, Column>();

  for (const [targetId, group] of targetTrunks) {
    const minToX = Math.min(...group.map((a) => a.toX));
    const baseX = minToX - ARROW_STUB;
    columns.set(`forward-target|${targetId}`, {
      baseX,
      minX: Math.max(baseX - 4 * staggerStep, ...group.map((a) => a.fromX + 4)),
      maxX: Math.min(...group.map((a) => a.toX - 8)),
      firstSign: -1,
      maxSteps: 4,
      spans: group.map((a) => ({
        y1: Math.min(a.fromY, a.toY),
        y2: Math.max(a.fromY, a.toY),
        sourceId: a.sourceId,
        targetId: a.targetId,
      })),
    });
  }

  for (const [sourceId, group] of forwardBySource) {
    const minToX = Math.min(...group.map((a) => a.toX));
    const fromX = group[0].fromX;
    // Every forward arrow from a source leaves along one trunk: the tightest valid turn in the group
    const baseX = Math.min(...group.map((a) => defaultTurnX(a)));
    columns.set(`forward|${sourceId}`, {
      baseX,
      minX: Math.min(baseX, fromX + 4),
      maxX: Math.max(baseX, minToX - 8),
      firstSign: 1,
      maxSteps: 5,
      spans: group.map((a) => ({
        y1: Math.min(a.fromY, a.toY),
        y2: Math.max(a.fromY, a.toY),
        sourceId: a.sourceId,
        targetId: a.targetId,
      })),
    });
  }

  for (const arrow of backward) {
    const lY = laneY.get(laneKey(arrow))!;

    const exitKey = `exit|${arrow.sourceId}`;
    const exitX = arrow.fromX + ARROW_STUB;
    let exit = columns.get(exitKey);
    if (!exit) {
      exit = {
        baseX: exitX,
        minX: arrow.fromX + 4,
        maxX: exitX + 3 * staggerStep,
        firstSign: 1,
        maxSteps: 4,
        spans: [],
      };
      columns.set(exitKey, exit);
    }
    exit.spans.push({
      y1: Math.min(arrow.fromY, lY),
      y2: Math.max(arrow.fromY, lY),
      sourceId: arrow.sourceId,
      targetId: arrow.targetId,
    });

    const entryKey = `entry|${arrow.targetId}`;
    const entryX = arrow.toX - ARROW_STUB;
    let entry = columns.get(entryKey);
    if (!entry) {
      entry = {
        baseX: entryX,
        minX: entryX - 4 * staggerStep,
        maxX: arrow.toX - 8,
        // Shifting left lengthens the final approach; shifting right would squeeze the arrowhead
        firstSign: -1,
        maxSteps: 4,
        spans: [],
      };
      columns.set(entryKey, entry);
    }
    entry.spans.push({
      y1: Math.min(lY, arrow.toY),
      y2: Math.max(lY, arrow.toY),
      sourceId: arrow.sourceId,
      targetId: arrow.targetId,
    });
  }

  const columnList = Array.from(columns.entries()).sort(([ka, a], [kb, b]) => {
    if (Math.abs(a.baseX - b.baseX) > 0.1) return a.baseX - b.baseX;
    const minYa = Math.min(...a.spans.map((s) => s.y1));
    const minYb = Math.min(...b.spans.map((s) => s.y1));
    if (minYa !== minYb) return minYa - minYb;
    return ka.localeCompare(kb);
  });

  const placed: PlacedSpan[] = [];
  const columnX = new Map<string, number>();

  for (const [key, column] of columnList) {
    const collides = (x: number) =>
      column.spans.some((span) =>
        placed.some(
          (p) =>
            !mayShareTrack(p, span) &&
            Math.abs(p.x - x) < minSeparation &&
            overlapLength(span.y1, span.y2, p.y1, p.y2) > MIN_TRACK_OVERLAP,
        ),
      );

    let chosen = column.baseX;
    if (collides(column.baseX)) {
      const tried = new Set<number>([column.baseX]);
      search: for (let step = 1; step <= column.maxSteps; step++) {
        for (const sign of [column.firstSign, -column.firstSign]) {
          // Clamp first so the collision test sees the x that would actually be drawn
          const candidate = Math.max(column.minX, Math.min(column.maxX, column.baseX + sign * step * staggerStep));
          if (tried.has(candidate)) continue;
          tried.add(candidate);
          if (!collides(candidate)) {
            chosen = candidate;
            break search;
          }
        }
      }
      // Narrow ranges (tight gaps) may not fit whole steps: fall back to the nearest free pixel
      if (chosen === column.baseX) {
        const span = Math.ceil(column.maxX - column.minX);
        for (let delta = 1; delta <= span; delta++) {
          const free = [column.baseX + delta, column.baseX - delta].find(
            (x) => x >= column.minX && x <= column.maxX && !collides(x),
          );
          if (free !== undefined) {
            chosen = free;
            break;
          }
        }
      }
    }

    columnX.set(key, chosen);
    for (const span of column.spans) placed.push({ ...span, x: chosen });
  }

  // 3. Build paths from the assigned tracks
  const assigned = arrows.map((arrow) => {
    const kind = kindOf(arrow);
    let midXOffset = 0;
    let laneYOffset = 0;
    let pathOptions: ArrowPathOptions = { cornerRadius };

    if (kind === 'forward') {
      const turnX = (columnX.get(`forward-target|${arrow.targetId}`) ?? columnX.get(`forward|${arrow.sourceId}`))!;
      midXOffset = turnX - defaultTurnX(arrow);
      pathOptions = { cornerRadius, turnX };
    } else if (kind === 'backward') {
      const lane = lanes.get(laneKey(arrow))!;
      const y = laneY.get(laneKey(arrow))!;
      const exitX = columnX.get(`exit|${arrow.sourceId}`)!;
      const entryX = columnX.get(`entry|${arrow.targetId}`)!;
      laneYOffset = y - lane.baseY;
      midXOffset = exitX - (arrow.fromX + ARROW_STUB);
      pathOptions = { cornerRadius, exitX, entryX, laneY: y };
    }

    return { arrow, kind, midXOffset, laneYOffset, pathOptions };
  });

  // 3b. Early source branch-off: when a source bar sends forward/straight arrows past an earlier
  // turn column, keep only the earliest-turning group on y = fromY and split continuing arrows
  // early into row-gap lanes so they cross earlier vertical trunks cleanly in the row gap.
  const outgoingForwardOrStraightBySource = new Map<string, number[]>();
  for (let i = 0; i < assigned.length; i++) {
    const item = assigned[i];
    if (item.kind === 'forward' || item.kind === 'straight') {
      const list = outgoingForwardOrStraightBySource.get(item.arrow.sourceId);
      if (list) list.push(i);
      else outgoingForwardOrStraightBySource.set(item.arrow.sourceId, [i]);
    }
  }

  for (const [sourceId, indices] of outgoingForwardOrStraightBySource) {
    const forwardTurns = indices
      .filter((i) => assigned[i].kind === 'forward' && assigned[i].pathOptions.turnX !== undefined)
      .map((i) => assigned[i].pathOptions.turnX!);
    if (forwardTurns.length === 0) continue;

    const earliestTurnX = Math.min(...forwardTurns);
    const continuing = indices.filter((i) => {
      const item = assigned[i];
      if (item.kind === 'forward') {
        return item.pathOptions.turnX! > earliestTurnX + 0.1;
      }
      // Straight same-row arrow continuing past an earlier turn column
      return item.arrow.toX > earliestTurnX + 0.1;
    });
    if (continuing.length === 0) continue;

    const fromX = assigned[continuing[0]].arrow.fromX;
    const fromY = assigned[continuing[0]].arrow.fromY;

    // Direction of earliest-turning arrows (helps place continuing straight arrows on opposite side)
    const earliestDirs = new Set(
      indices
        .filter(
          (i) => assigned[i].kind === 'forward' && Math.abs(assigned[i].pathOptions.turnX! - earliestTurnX) <= 0.1,
        )
        .map((i) => (assigned[i].arrow.toY < fromY ? -1 : 1)),
    );
    const defaultStraightDir: 1 | -1 = earliestDirs.size === 1 ? (earliestDirs.has(1) ? -1 : 1) : -1;

    const gap = earliestTurnX - fromX;
    const baseSplitX =
      gap >= 10
        ? Math.max(fromX + 4, Math.min(fromX + ARROW_STUB, earliestTurnX - 6))
        : Math.max(fromX + 2, Math.min(earliestTurnX - 1, fromX + gap / 2));

    const bySide = new Map<1 | -1, number[]>();
    for (const i of continuing) {
      const item = assigned[i];
      const dir: 1 | -1 = item.kind === 'straight' ? defaultStraightDir : item.arrow.toY < fromY ? -1 : 1;
      const list = bySide.get(dir);
      if (list) list.push(i);
      else bySide.set(dir, [i]);
    }

    const hasBothSides = bySide.has(-1) && bySide.has(1);
    for (const [dir, sideIndices] of bySide) {
      let splitX = baseSplitX;
      if (hasBothSides && dir === 1) {
        splitX = baseSplitX + 6 <= earliestTurnX - 2 ? baseSplitX + 6 : Math.max(fromX + 2, baseSplitX - 4);
      }

      const baseLaneY = fromY + dir * ARROW_LANE_OFFSET;
      const spans = sideIndices.map((i) => {
        const item = assigned[i];
        const endX =
          item.kind === 'straight' ? Math.max(splitX + 2, item.arrow.toX - ARROW_STUB) : item.pathOptions.turnX!;
        return { x1: Math.min(splitX, endX), x2: Math.max(splitX, endX), targetId: item.arrow.targetId };
      });

      const laneCollides = (y: number) =>
        spans.some((span) =>
          placedLanes.some(
            (p) =>
              !mayShareTrack(p, { sourceId, targetId: span.targetId }) &&
              Math.abs(p.y - y) < minLaneSeparation &&
              overlapLength(span.x1, span.x2, p.x1, p.x2) > MIN_TRACK_OVERLAP,
          ),
        );

      let chosenLaneY = baseLaneY;
      for (let step = 0; step <= ARROW_LANE_MAX_STEPS; step++) {
        const candidate = baseLaneY + dir * step * ARROW_LANE_STAGGER_STEP;
        if (!laneCollides(candidate)) {
          chosenLaneY = candidate;
          break;
        }
      }

      // Avoid placing the short split drop on top of an unrelated vertical column
      const splitY1 = Math.min(fromY, chosenLaneY);
      const splitY2 = Math.max(fromY, chosenLaneY);
      const splitMinX = gap >= 10 ? fromX + 4 : fromX + 2;
      const splitMaxX = earliestTurnX - 1;
      const splitCollides = (x: number) =>
        sideIndices.some((i) => {
          const item = assigned[i];
          return placed.some(
            (p) =>
              !mayShareTrack(p, { sourceId, targetId: item.arrow.targetId }) &&
              Math.abs(p.x - x) < minSeparation &&
              overlapLength(splitY1, splitY2, p.y1, p.y2) > MIN_TRACK_OVERLAP,
          );
        });
      if (splitCollides(splitX)) {
        const tried = new Set<number>([splitX]);
        for (let step = 1; step <= 4; step++) {
          let found = false;
          for (const sign of [-1, 1]) {
            const candidate = Math.max(splitMinX, Math.min(splitMaxX, splitX + sign * step * staggerStep));
            if (tried.has(candidate)) continue;
            tried.add(candidate);
            if (!splitCollides(candidate)) {
              splitX = candidate;
              found = true;
              break;
            }
          }
          if (found) break;
        }
      }

      for (const span of spans) {
        placedLanes.push({
          y: chosenLaneY,
          x1: Math.min(splitX, span.x2),
          x2: span.x2,
          sourceId,
          targetId: span.targetId,
        });
      }
      for (const i of sideIndices) {
        const item = assigned[i];
        placed.push({
          x: splitX,
          y1: splitY1,
          y2: splitY2,
          sourceId,
          targetId: item.arrow.targetId,
        });
        const turnX =
          item.kind === 'straight' ? Math.max(splitX + 2, item.arrow.toX - ARROW_STUB) : item.pathOptions.turnX;
        item.pathOptions = { ...item.pathOptions, splitX, laneY: chosenLaneY, turnX };
        item.laneYOffset = chosenLaneY - baseLaneY;
      }
    }
  }

  // 4. Post-routing 4-way intersection guard + single-pass junction & hop analysis
  const arrowEdges = assigned.map((a) => a.arrow);
  let waypoints = assigned.map((a) => arrowWaypoints(a.arrow, a.pathOptions));
  let analyzed = analyzeJunctions(waypoints, arrowEdges);

  const triedLaneAdjustments = new Set<string>();
  for (let pass = 0; pass < 12; pass++) {
    const fourWay = analyzed.junctions.find((j) => j.dirs.size >= 4);
    if (!fourWay) break;

    // Pick a route passing straight horizontally through the 4-way intersection to offset into a lane
    const passThroughIdx =
      fourWay.arrowIndices.find((idx) => {
        const dirs = fourWay.routeDirs.get(idx);
        return dirs?.has('left') && dirs?.has('right');
      }) ?? fourWay.arrowIndices[fourWay.arrowIndices.length - 1];

    const targetItem = assigned[passThroughIdx];
    const fromY = targetItem.arrow.fromY;
    const fromX = targetItem.arrow.fromX;
    let adjusted = false;

    if (targetItem.pathOptions.laneY !== undefined) {
      const currentY = targetItem.pathOptions.laneY;
      const currentDir: 1 | -1 = currentY < fromY ? -1 : 1;
      const candidates: number[] = [];
      for (let step = 1; step <= ARROW_LANE_MAX_STEPS + 2; step++) {
        candidates.push(currentY + currentDir * step * ARROW_LANE_STAGGER_STEP);
      }
      for (let step = 0; step <= ARROW_LANE_MAX_STEPS + 2; step++) {
        candidates.push(fromY - currentDir * (ARROW_LANE_OFFSET + step * ARROW_LANE_STAGGER_STEP));
      }
      for (const candY of candidates) {
        const key = `${passThroughIdx}|${round(candY)}`;
        if (triedLaneAdjustments.has(key)) continue;
        triedLaneAdjustments.add(key);
        targetItem.pathOptions = { ...targetItem.pathOptions, laneY: candY };
        adjusted = true;
        break;
      }
    } else if (targetItem.kind === 'straight') {
      const splitX = Math.max(fromX + 4, Math.min(fromX + ARROW_STUB, fourWay.x - 6));
      const candY = fromY - ARROW_LANE_OFFSET;
      const key = `${passThroughIdx}|${round(candY)}`;
      if (!triedLaneAdjustments.has(key)) {
        triedLaneAdjustments.add(key);
        targetItem.pathOptions = {
          ...targetItem.pathOptions,
          splitX,
          laneY: candY,
          turnX: Math.max(splitX + 2, targetItem.arrow.toX - ARROW_STUB),
        };
        adjusted = true;
      }
    }

    if (!adjusted) break;
    waypoints = assigned.map((a) => arrowWaypoints(a.arrow, a.pathOptions));
    analyzed = analyzeJunctions(waypoints, arrowEdges);
  }

  const hops = findHopsInternal(analyzed.simplified, analyzed.junctions, true);
  const junctions = analyzed.junctions;

  return assigned.map(({ arrow, midXOffset, laneYOffset, pathOptions }, i) => {
    const arrowJunctions = junctions.filter((j) => j.arrowIndices.includes(i)).map((j) => ({ x: j.x, y: j.y }));

    return {
      ...arrow,
      path: buildArrowPath(arrow, { ...pathOptions, hops: hops[i] }),
      midXOffset,
      laneYOffset,
      junctions: arrowJunctions,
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
 * Turn every `blocks` relation into the arrow to draw. A relation with a hidden end (under a collapsed
 * parent) attaches to the collapsed ancestor's bar instead; relations that end up on a single bar (a
 * parent and its own sub-issue, or two siblings under one collapsed parent) are dropped, and relations
 * that land on the same pair of bars are merged into one arrow.
 */
export function resolveDependencyEdges(
  tasks: Task[],
  hiddenInto: ReadonlyMap<string, string> = new Map(),
): DependencyEdge[] {
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const edges = new Map<string, DependencyEdge>();

  for (const task of tasks) {
    for (const blockedId of task.blocks) {
      const blocked = taskById.get(blockedId);
      if (!blocked) continue;

      const sourceId = hiddenInto.get(task.id) ?? task.id;
      const targetId = hiddenInto.get(blockedId) ?? blockedId;
      if (sourceId === targetId) continue;

      const key = `${sourceId}->${targetId}`;
      let edge = edges.get(key);
      if (!edge) {
        edge = { sourceId, targetId, members: [], crossProject: false };
        edges.set(key, edge);
      }
      if (!edge.members.some((m) => m.sourceId === task.id && m.targetId === blockedId)) {
        edge.members.push({ sourceId: task.id, targetId: blockedId });
      }
      if (
        task.isExternal ||
        blocked.isExternal ||
        (task.projectId && blocked.projectId && task.projectId !== blocked.projectId)
      ) {
        edge.crossProject = true;
      }
    }
  }

  return [...edges.values()];
}
