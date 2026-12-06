import { describe, expect, it } from 'vitest';
import type { Task } from '@/types';
import {
  ARROW_CORNER_RADIUS,
  ARROW_DIRECT_MIN_GAP,
  ARROW_HOP_RADIUS,
  ARROW_LANE_CLEARANCE,
  ARROW_LANE_MAX_STEPS,
  ARROW_LANE_OFFSET,
  ARROW_LANE_STAGGER_STEP,
  ARROW_STAGGER_STEP,
  ARROW_STUB,
  buildArrowPath,
  findHops,
  findJunctions,
  resolveDependencyEdges,
  routeDependencyArrows,
  type ArrowEndpoints,
  type DependencyArrowEdge,
} from './dependencyArrows';
import { BAR_HEIGHT, ROW_HEIGHT } from './ganttLayout';

/**
 * How far a highlighted bar's ring reaches past the bar: `ring-2 ring-offset-1` in GanttRow.tsx.
 * (It was offset-2, 4px. The tighter ring leaves more room between the bar's own arrow lane and the ring.)
 */
const HIGHLIGHT_RING = 3;

/** Longest arrowhead, in px — `markerWidth` 8 at userSpaceOnUse in DependencyArrows.tsx */
const ARROW_HEAD = 8;

/** Every x and y coordinate referenced by a path, in order */
function points(path: string): { x: number; y: number }[] {
  const result: { x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  for (const cmd of path.trim().split(/\s(?=[MHVLQA])/)) {
    const [op, ...args] = cmd.split(/\s+/);
    if (op === 'M' || op === 'L') {
      [x, y] = args.map(Number);
      result.push({ x, y });
    } else if (op === 'H') {
      x = Number(args[0]);
      result.push({ x, y });
    } else if (op === 'V') {
      y = Number(args[0]);
      result.push({ x, y });
    } else if (op === 'Q') {
      const nums = args.join(' ').replace(/,/g, ' ').trim().split(/\s+/).map(Number);
      // nums: [cx, cy, endX, endY]
      result.push({ x: nums[0], y: nums[1] });
      x = nums[2];
      y = nums[3];
      result.push({ x, y });
    } else if (op === 'A') {
      // args: rx ry rotation large-arc sweep endX endY
      x = Number(args[5]);
      y = Number(args[6]);
      result.push({ x, y });
    }
  }
  return result;
}

describe('buildArrowPath', () => {
  const forward: ArrowEndpoints = { fromX: 100, fromY: 50, toX: 300, toY: 94 };

  it('draws a straight line between bars on the same row', () => {
    const path = buildArrowPath({ fromX: 100, fromY: 50, toX: 300, toY: 50 });
    expect(path).toBe('M 100 50 H 300');
  });

  it('turns close to the source bar with rounded elbows for forward dependencies', () => {
    const path = buildArrowPath(forward);
    // Turns near the source at fromX + ARROW_STUB = 112 instead of halfway (200)
    // Corner 1: (112 - 6, 50) -> Q 112 50, 112 56
    // Corner 2: (112, 94 - 6) -> Q 112 94, 118 94
    expect(path).toBe('M 100 50 H 106 Q 112 50, 112 56 V 88 Q 112 94, 118 94 H 300');

    // With sharp corners (cornerRadius: 0), matches exact right angles near source
    const sharp = buildArrowPath(forward, { cornerRadius: 0 });
    expect(sharp).toBe('M 100 50 H 112 V 94 H 300');
  });

  it('dynamically clamps corner radius on short segments so corners never invert or overshoot', () => {
    // Vertical distance is only 8px (< 2 * ARROW_CORNER_RADIUS = 12px)
    // Each corner radius is clamped to 8 / 2 = 4px
    const tightVertical = buildArrowPath({ fromX: 100, fromY: 50, toX: 300, toY: 58 });
    expect(tightVertical).toBe('M 100 50 H 108 Q 112 50, 112 54 Q 112 58, 116 58 H 300');

    // Horizontal distance before turn is only 6px (< 12px)
    const tightHorizontal = buildArrowPath({ fromX: 100, fromY: 50, toX: 118, toY: 94 });
    // When dx = 18 (< 24), turn happens at toX - ARROW_STUB = 118 - 12 = 106
    // First segment length = 106 - 100 = 6px => radius at first corner clamped to 6 / 2 = 3px
    expect(tightHorizontal).toContain('M 100 50 H 103 Q 106 50, 106 53');
  });

  it('routes around through the lane beside the source row when the target starts first', () => {
    const path = buildArrowPath({ fromX: 300, fromY: 50, toX: 100, toY: 94 });
    // Exits right to 312, drops to the lane, runs back to 88, drops to toY 94, enters toX 100
    expect(path).toContain('M 300 50');
    expect(path).toContain('H 100');
    // All 4 corners have rounded elbows (Q commands)
    const qMatches = path.match(/Q/g);
    expect(qMatches?.length).toBe(4);

    // With cornerRadius: 0, matches exact right angles
    const sharp = buildArrowPath({ fromX: 300, fromY: 50, toX: 100, toY: 94 }, { cornerRadius: 0 });
    expect(sharp).toBe(`M 300 50 H 312 V ${50 + ARROW_LANE_OFFSET} H 88 V 94 H 100`);
  });

  it('puts the lane on the side the target is on, so it never runs along another row', () => {
    const below = buildArrowPath({ fromX: 300, fromY: 150, toX: 100, toY: 262 }, { cornerRadius: 0 });
    const above = buildArrowPath({ fromX: 300, fromY: 150, toX: 100, toY: 38 }, { cornerRadius: 0 });
    expect(points(below).some((p) => p.y === 150 + ARROW_LANE_OFFSET)).toBe(true);
    expect(points(above).some((p) => p.y === 150 - ARROW_LANE_OFFSET)).toBe(true);
    // The midpoint of a two-row gap lands on the row between them — avoid it
    expect(points(below).some((p) => p.y === 206)).toBe(false);
    expect(points(above).some((p) => p.y === 94)).toBe(false);
  });

  it('offsets the lane below the row when a dependency doubles back within one row', () => {
    const fromY = 50;
    const path = buildArrowPath({ fromX: 300, fromY, toX: 100, toY: fromY }, { cornerRadius: 0 });
    expect(points(path).some((p) => p.y === fromY + ARROW_LANE_OFFSET)).toBe(true);
  });

  it('keeps a forward dependency moving forwards as the gap narrows', () => {
    expect(
      buildArrowPath({ fromX: 100, fromY: 50, toX: 100 + ARROW_DIRECT_MIN_GAP, toY: 94 }, { cornerRadius: 0 }),
    ).toBe('M 100 50 H 112 V 94 H 124');
    expect(buildArrowPath({ fromX: 100, fromY: 50, toX: 123, toY: 94 }, { cornerRadius: 0 })).toBe(
      'M 100 50 H 111 V 94 H 123',
    );
    expect(buildArrowPath({ fromX: 100, fromY: 50, toX: 100 + ARROW_STUB, toY: 94 }, { cornerRadius: 0 })).toBe(
      'M 100 50 V 94 H 112',
    );

    for (let gap = ARROW_STUB; gap <= 40; gap++) {
      const xs = points(buildArrowPath({ fromX: 100, fromY: 50, toX: 100 + gap, toY: 94 }, { cornerRadius: 0 })).map(
        (p) => p.x,
      );
      // Never travels left of the source, and always approaches over a full stub
      expect(Math.min(...xs)).toBe(100);
      expect(100 + gap - xs[xs.length - 2]).toBeGreaterThanOrEqual(ARROW_STUB);
    }
  });

  it('routes around only when there is no room to enter the target directly', () => {
    const tight = buildArrowPath({ fromX: 100, fromY: 50, toX: 100 + ARROW_STUB - 1, toY: 94 }, { cornerRadius: 0 });
    const direct = buildArrowPath({ fromX: 100, fromY: 50, toX: 100 + ARROW_STUB, toY: 94 }, { cornerRadius: 0 });
    expect(points(tight)).toHaveLength(6);
    expect(points(direct)).toHaveLength(3);
  });

  it('leaves room for the arrowhead on the final approach of every route', () => {
    const cases: ArrowEndpoints[] = [
      { fromX: 100, fromY: 50, toX: 400, toY: 94 },
      { fromX: 100, fromY: 50, toX: 112, toY: 94 },
      { fromX: 300, fromY: 50, toX: 100, toY: 94 },
      { fromX: 100, fromY: 50, toX: 105, toY: 50 },
    ];
    for (const endpoints of cases) {
      const pts = points(buildArrowPath(endpoints, { cornerRadius: 0 }));
      const approach = Math.abs(pts[pts.length - 1].x - pts[pts.length - 2].x);
      expect(approach).toBeGreaterThanOrEqual(ARROW_HEAD);
    }
  });

  it('runs its lane clear of the source bar but inside the row gap', () => {
    expect(ARROW_LANE_OFFSET).toBeGreaterThan(BAR_HEIGHT / 2);
    expect(ARROW_LANE_OFFSET).toBeLessThan(ROW_HEIGHT - BAR_HEIGHT / 2);
    expect(ARROW_LANE_OFFSET).toBe(BAR_HEIGHT / 2 + ARROW_LANE_CLEARANCE);
    // The first lane stays clear of the highlight ring around its own bar
    expect(ARROW_LANE_OFFSET - BAR_HEIGHT / 2).toBeGreaterThanOrEqual(HIGHLIGHT_RING + 1);
  });

  it("keeps every staggered lane short of the next row's bar", () => {
    expect(ARROW_LANE_MAX_STEPS).toBeGreaterThanOrEqual(1);
    const outermostLane = ARROW_LANE_OFFSET + ARROW_LANE_MAX_STEPS * ARROW_LANE_STAGGER_STEP;
    expect(outermostLane).toBeLessThanOrEqual(ROW_HEIGHT - BAR_HEIGHT / 2 - 2);
  });

  it('never staggers lanes beyond the row gap, even with more overlapping lanes than tracks', () => {
    const arrows = Array.from({ length: ARROW_LANE_MAX_STEPS + 3 }, (_, i) => ({
      sourceId: `S${i}`,
      targetId: `T${i}`,
      fromX: 400 - i * 20,
      fromY: 50,
      toX: 100 - i * 10,
      toY: 50 + ROW_HEIGHT * (i + 1),
    }));
    for (const r of routeDependencyArrows(arrows)) {
      expect(r.laneYOffset).toBeLessThanOrEqual(ARROW_LANE_MAX_STEPS * ARROW_LANE_STAGGER_STEP);
    }
  });

  it('starts on the source and ends on the target with horizontal final approach', () => {
    for (const endpoints of [forward, { fromX: 300, fromY: 50, toX: 100, toY: 94 }]) {
      const pts = points(buildArrowPath(endpoints));
      expect(pts[0]).toEqual({ x: endpoints.fromX, y: endpoints.fromY });
      expect(pts[pts.length - 1]).toEqual({ x: endpoints.toX, y: endpoints.toY });

      // Path ends with H ${toX} so the last token in d is always toX
      const path = buildArrowPath(endpoints);
      expect(path.endsWith(`H ${endpoints.toX}`)).toBe(true);
    }
  });
});

/** Vertical runs (same x, different y) of a path routed with sharp corners */
function verticals(path: string): { x: number; y1: number; y2: number }[] {
  const pts = points(path);
  const result: { x: number; y1: number; y2: number }[] = [];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].x === pts[i - 1].x && pts[i].y !== pts[i - 1].y) {
      result.push({ x: pts[i].x, y1: Math.min(pts[i].y, pts[i - 1].y), y2: Math.max(pts[i].y, pts[i - 1].y) });
    }
  }
  return result;
}

function horizontals(path: string): { y: number; x1: number; x2: number }[] {
  const pts = points(path);
  const result: { y: number; x1: number; x2: number }[] = [];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].y === pts[i - 1].y && pts[i].x !== pts[i - 1].x) {
      result.push({ y: pts[i].y, x1: Math.min(pts[i].x, pts[i - 1].x), x2: Math.max(pts[i].x, pts[i - 1].x) });
    }
  }
  return result;
}

const route = (arrows: DependencyArrowEdge[]) => routeDependencyArrows(arrows, { cornerRadius: 0 });

/**
 * Asserts the layout invariant: two vertical runs may only sit on top of each other when their
 * arrows share a source or a target.
 */
function expectNoUnrelatedVerticalOverlap(routed: ReturnType<typeof route>) {
  for (let i = 0; i < routed.length; i++) {
    for (let j = i + 1; j < routed.length; j++) {
      const a = routed[i];
      const b = routed[j];
      if (a.sourceId === b.sourceId || a.targetId === b.targetId) continue;
      for (const va of verticals(a.path)) {
        for (const vb of verticals(b.path)) {
          const overlap = Math.min(va.y2, vb.y2) - Math.max(va.y1, vb.y1);
          if (overlap > 2) {
            expect(
              Math.abs(va.x - vb.x),
              `${a.sourceId}->${a.targetId} (x=${va.x}) vs ${b.sourceId}->${b.targetId} (x=${vb.x})`,
            ).toBeGreaterThanOrEqual(ARROW_STAGGER_STEP - 1);
          }
        }
      }
    }
  }
}

describe('routeDependencyArrows', () => {
  it('combines arrows with the same source to exit along the exact same trunk and turn', () => {
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-2', fromX: 100, fromY: 50, toX: 300, toY: 94 },
      { sourceId: 'task-1', targetId: 'task-3', fromX: 100, fromY: 50, toX: 400, toY: 150 },
    ];
    const routed = routeDependencyArrows(arrows);
    expect(routed).toHaveLength(2);
    expect(routed[0].midXOffset).toBe(0);
    expect(routed[1].midXOffset).toBe(0);

    // Both leave (100, 50) and turn at x = 112 with exact same initial path
    expect(routed[0].path.startsWith('M 100 50 H 106 Q 112 50, 112 56')).toBe(true);
    expect(routed[1].path.startsWith('M 100 50 H 106 Q 112 50, 112 56')).toBe(true);
  });

  it('converges arrows with the same destination onto the exact same horizontal final approach', () => {
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-3', fromX: 100, fromY: 50, toX: 400, toY: 150 },
      { sourceId: 'task-2', targetId: 'task-3', fromX: 200, fromY: 100, toX: 400, toY: 150 },
    ];
    const routed = routeDependencyArrows(arrows);
    expect(routed).toHaveLength(2);

    // Both enter (400, 150) horizontally along y = 150
    expect(routed[0].path.endsWith('H 400')).toBe(true);
    expect(routed[1].path.endsWith('H 400')).toBe(true);
  });

  it('staggers vertical tracks of unrelated arrows that share the same midX column and overlap vertically', () => {
    // Both sources end at fromX = 100, so both default to midX = 112
    // Vertical span for arrow 1 is 50 -> 150
    // Vertical span for arrow 2 is 80 -> 200 (overlaps with arrow 1)
    // Different sourceId AND different targetId => unrelated => stagger!
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-2', fromX: 100, fromY: 50, toX: 300, toY: 150 },
      { sourceId: 'task-3', targetId: 'task-4', fromX: 100, fromY: 80, toX: 300, toY: 200 },
    ];
    const routed = routeDependencyArrows(arrows);
    expect(routed).toHaveLength(2);
    expect(routed[0].midXOffset).not.toBe(routed[1].midXOffset);
    expect(Math.abs(routed[0].midXOffset - routed[1].midXOffset)).toBeGreaterThanOrEqual(ARROW_STAGGER_STEP);
  });

  it('does not stagger arrows when vertical spans do not overlap', () => {
    // Arrow 1 spans y: 50 -> 100
    // Arrow 2 spans y: 150 -> 200 (no vertical overlap)
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-2', fromX: 100, fromY: 50, toX: 300, toY: 100 },
      { sourceId: 'task-3', targetId: 'task-4', fromX: 100, fromY: 150, toX: 300, toY: 200 },
    ];
    const routed = routeDependencyArrows(arrows);
    expect(routed[0].midXOffset).toBe(0);
    expect(routed[1].midXOffset).toBe(0);
  });

  it('staggers A->T1 and B->T3 even though A and B also share the target T2', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'T1', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      { sourceId: 'A', targetId: 'T2', fromX: 100, fromY: 50, toX: 400, toY: 218 },
      { sourceId: 'B', targetId: 'T2', fromX: 100, fromY: 106, toX: 400, toY: 218 },
      { sourceId: 'B', targetId: 'T3', fromX: 100, fromY: 106, toX: 300, toY: 274 },
    ]);
    const [aT1, aT2, bT2, bT3] = routed.map((r) => verticals(r.path).at(-1)!);

    // A->T2 and B->T2 converge on the shared target trunk T2
    expect(aT2.x).toBe(bT2.x);
    // A->T1 (50..162) and B->T3 (106..274) are unrelated and overlap, so they cannot share a column
    expect(Math.abs(aT1.x - bT3.x)).toBeGreaterThanOrEqual(ARROW_STAGGER_STEP);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('checks candidates against the final x of every placed column, not their unshifted x', () => {
    // A and B both want x = 112; C wants x = 118. B gets pushed to 118 and C must then move again.
    const routed = route([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 218 },
      { sourceId: 'B', targetId: 'TB', fromX: 100, fromY: 78, toX: 300, toY: 246 },
      { sourceId: 'C', targetId: 'TC', fromX: 106, fromY: 106, toX: 300, toY: 274 },
    ]);
    const xs = routed.map((r) => verticals(r.path)[0].x);
    expect(new Set(xs).size).toBe(3);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('keeps one shared trunk for a source with both wide and tight gaps', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'wide', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      // 18px gap: direct turn would be at 106, not 112
      { sourceId: 'A', targetId: 'tight', fromX: 100, fromY: 50, toX: 118, toY: 218 },
    ]);
    const [wide, tight] = routed.map((r) => verticals(r.path)[0]);
    expect(wide.x).toBe(tight.x);
    expect(wide.x).toBe(106);
    // Each still enters its target with a full arrowhead's worth of approach
    expect(routed[0].path.endsWith('H 300')).toBe(true);
    expect(300 - wide.x).toBeGreaterThanOrEqual(ARROW_STUB);
    expect(118 - tight.x).toBeGreaterThanOrEqual(ARROW_STUB);
  });

  it('draws the exact assigned column instead of recomputing it', () => {
    const [routed] = routeDependencyArrows(
      [{ sourceId: 'A', targetId: 'B', fromX: 100, fromY: 50, toX: 300, toY: 162 }],
      {
        cornerRadius: 0,
      },
    );
    expect(routed.path).toBe('M 100 50 H 112 V 162 H 300');
    expect(buildArrowPath({ fromX: 100, fromY: 50, toX: 300, toY: 162 }, { cornerRadius: 0, turnX: 130 })).toBe(
      'M 100 50 H 130 V 162 H 300',
    );
  });

  it('staggers the long entry runs (toX - stub) of backwards arrows into different targets', () => {
    // Two targets in rows 3 and 4 start at the same x; sources are to their right in rows 1 and 2
    const routed = route([
      { sourceId: 'S1', targetId: 'T1', fromX: 400, fromY: 50, toX: 100, toY: 162 },
      { sourceId: 'S2', targetId: 'T2', fromX: 420, fromY: 106, toX: 100, toY: 218 },
    ]);
    const entries = routed.map((r) => verticals(r.path).find((v) => v.x < 100)!);
    expect(entries.some((e) => e.x === 100 - ARROW_STUB)).toBe(true);
    expect(entries[0].x).not.toBe(entries[1].x);
    // Shifts left, lengthening the approach rather than squeezing the arrowhead
    expect(Math.max(...entries.map((e) => e.x))).toBeLessThanOrEqual(100 - ARROW_STUB);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('lets backwards arrows into one target share the entry column and exits from one source share the exit', () => {
    const routed = route([
      { sourceId: 'S1', targetId: 'T', fromX: 400, fromY: 50, toX: 100, toY: 218 },
      { sourceId: 'S2', targetId: 'T', fromX: 420, fromY: 106, toX: 100, toY: 218 },
    ]);
    const entries = routed.map((r) => verticals(r.path).find((v) => v.x < 100)!);
    expect(entries[0].x).toBe(entries[1].x);

    const sameSource = route([
      { sourceId: 'S', targetId: 'T1', fromX: 400, fromY: 50, toX: 100, toY: 162 },
      { sourceId: 'S', targetId: 'T2', fromX: 400, fromY: 50, toX: 80, toY: 218 },
    ]);
    const exits = sameSource.map((r) => verticals(r.path)[0]);
    expect(exits[0].x).toBe(412);
    expect(exits[1].x).toBe(412);
    expect(horizontals(sameSource[0].path).some((h) => h.y === 50 + ARROW_LANE_OFFSET)).toBe(true);
    expect(horizontals(sameSource[1].path).some((h) => h.y === 50 + ARROW_LANE_OFFSET)).toBe(true);
  });

  it('staggers forward columns against backwards exit and entry columns in the same system', () => {
    const routed = route([
      // Forward column at 112 spanning rows 1-3
      { sourceId: 'F', targetId: 'TF', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      // Backwards exit also wants 112 and drops from row 2 to its lane below (106..126)
      { sourceId: 'B', targetId: 'TB', fromX: 100, fromY: 106, toX: 60, toY: 218 },
      // Backwards entry at 288 collides with nothing, forward entry approach is horizontal
      { sourceId: 'C', targetId: 'TC', fromX: 500, fromY: 50, toX: 300, toY: 218 },
    ]);
    const forwardX = verticals(routed[0].path)[0].x;
    const exitX = verticals(routed[1].path)[0].x;
    expect(forwardX).not.toBe(exitX);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('staggers overlapping backwards lanes away from the source bar, never toward it', () => {
    // Below the bar: lanes at fromY + ARROW_LANE_OFFSET, then one lane step further — never closer than that
    const below = route([
      { sourceId: 'S1', targetId: 'T1', fromX: 400, fromY: 50, toX: 100, toY: 162 },
      { sourceId: 'S2', targetId: 'T2', fromX: 250, fromY: 50, toX: 50, toY: 218 },
    ]);
    const belowLanes = below.map((r) =>
      Math.max(
        ...horizontals(r.path)
          .map((h) => h.y)
          .filter((y) => y > 50 && y < 100),
      ),
    );
    expect(belowLanes).toContain(50 + ARROW_LANE_OFFSET);
    expect(belowLanes).toContain(50 + ARROW_LANE_OFFSET + ARROW_LANE_STAGGER_STEP);
    expect(Math.min(...belowLanes)).toBeGreaterThanOrEqual(50 + ARROW_LANE_OFFSET);

    // Above the bar: the same, mirrored
    const above = route([
      { sourceId: 'S1', targetId: 'T1', fromX: 400, fromY: 218, toX: 100, toY: 106 },
      { sourceId: 'S2', targetId: 'T2', fromX: 250, fromY: 218, toX: 50, toY: 50 },
    ]);
    const aboveLanes = above.map((r) =>
      Math.min(
        ...horizontals(r.path)
          .map((h) => h.y)
          .filter((y) => y < 218 && y > 170),
      ),
    );
    expect(aboveLanes).toContain(218 - ARROW_LANE_OFFSET);
    expect(aboveLanes).toContain(218 - ARROW_LANE_OFFSET - ARROW_LANE_STAGGER_STEP);
    expect(Math.max(...aboveLanes)).toBeLessThanOrEqual(218 - ARROW_LANE_OFFSET);
  });

  it('keeps clamped columns from landing on an occupied column', () => {
    // 24px gap: the column can only move within 104..116. +6 clamps to 116, which is too close
    // to A at 112, so B has to go the other way instead of being pushed onto A's track.
    const routed = route([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 124, toY: 162 },
      { sourceId: 'B', targetId: 'TB', fromX: 100, fromY: 78, toX: 124, toY: 218 },
    ]);
    const xs = routed.map((r) => verticals(r.path)[0].x);
    expect(xs[0]).toBe(112);
    expect(xs[1]).toBeLessThanOrEqual(106);
    for (const r of routed) {
      const pts = points(r.path);
      expect(124 - pts[pts.length - 2].x).toBeGreaterThanOrEqual(ARROW_HEAD);
    }
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('converges forward arrows that share a target onto a single vertical trunk', () => {
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-3', fromX: 100, fromY: 50, toX: 400, toY: 150 },
      { sourceId: 'task-2', targetId: 'task-3', fromX: 200, fromY: 100, toX: 400, toY: 150 },
    ];
    const routed = route(arrows);
    expect(routed).toHaveLength(2);

    const [v1] = verticals(routed[0].path);
    const [v2] = verticals(routed[1].path);
    // Both vertical segments share the exact same x near the target (400 - ARROW_STUB = 388)
    expect(v1.x).toBe(388);
    expect(v2.x).toBe(388);
    expect(v1.x).toBe(v2.x);

    // Both enter (400, 150) along y = 150
    expect(routed[0].path.endsWith('H 400')).toBe(true);
    expect(routed[1].path.endsWith('H 400')).toBe(true);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('gives precedence to shared target trunk when arrows share both source and target (A->C, B->C, A->D)', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'C', fromX: 100, fromY: 50, toX: 400, toY: 200 },
      { sourceId: 'B', targetId: 'C', fromX: 200, fromY: 100, toX: 400, toY: 200 },
      { sourceId: 'A', targetId: 'D', fromX: 100, fromY: 50, toX: 300, toY: 260 },
    ]);
    const [aC, bC, aD] = routed.map((r) => verticals(r.path).at(-1)!);

    // A->C and B->C share the target trunk near target C (400 - 12 = 388)
    expect(aC.x).toBe(388);
    expect(bC.x).toBe(388);
    expect(aC.x).toBe(bC.x);

    // A->D is the only arrow into D, so it stays with source trunk A near source (100 + 12 = 112)
    expect(aD.x).toBe(112);
    expect(aD.x).not.toBe(aC.x);

    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('falls back cleanly to per-source behaviour when a target group is infeasible, rejoining multi-arrow source trunks', () => {
    // Arrow 1: long gap (100 -> 300)
    // Arrow 2: tight gap (285 -> 300), gap is 15px (< 2 * ARROW_STUB = 24px)
    // Arrow 3: another arrow from source A (100 -> 300 to target D)
    // Placing turn at 300 - 12 = 288 violates source clearance for arrow 2 (minX > maxX)
    const routed = route([
      { sourceId: 'A', targetId: 'C', fromX: 100, fromY: 50, toX: 300, toY: 150 },
      { sourceId: 'B', targetId: 'C', fromX: 285, fromY: 100, toX: 300, toY: 150 },
      { sourceId: 'A', targetId: 'D', fromX: 100, fromY: 50, toX: 300, toY: 260 },
    ]);
    const [vAC, vBC, vAD] = routed.map((r) => verticals(r.path)[0]);

    // Infeasible to share target trunk C: A->C falls back and rejoins A's source trunk with A->D
    expect(vAC.x).toBe(112);
    expect(vAD.x).toBe(112);
    expect(vAC.x).toBe(vAD.x);

    // B->C falls back to B's source trunk, turning near target at 300 - 12 = 288 (defaultTurnX for gap 15)
    expect(vBC.x).toBe(288);
    expect(vBC.x).not.toBe(vAC.x);

    // Neither arrow routes backwards across its source bar
    for (const r of routed) {
      const pts = points(r.path);
      expect(pts[1].x).toBeGreaterThanOrEqual(pts[0].x);
    }
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('staggers a shared target trunk to the left as one unit and respects fromX + 4 clearance', () => {
    // Target C at toX = 400 (baseX = 388).
    // Arrow B->C has fromX = 376, so fromX + 4 = 380 (and fromX + ARROW_STUB = 388 <= 388).
    // An unrelated arrow occupies x = 388, forcing forward-target|C to shift left to 382.
    const routed = route([
      { sourceId: 'A', targetId: 'C', fromX: 100, fromY: 60, toX: 400, toY: 200 },
      { sourceId: 'B', targetId: 'C', fromX: 376, fromY: 100, toX: 400, toY: 200 },
      { sourceId: 'U1', targetId: 'U2', fromX: 376, fromY: 40, toX: 500, toY: 250 }, // baseX = 388
    ]);

    const [aC, bC] = routed.slice(0, 2).map((r) => verticals(r.path)[0]);
    // Both members of forward-target|C shift left together from 388 to 382
    expect(aC.x).toBe(382);
    expect(bC.x).toBe(382);
    expect(aC.x).toBe(bC.x);
    // Both stay clear of B's source bar at fromX + 4 = 380
    expect(bC.x).toBeGreaterThanOrEqual(376 + 4);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('preserves rounded elbows, crossing hops, and backwards lanes alongside shared target trunks', () => {
    // Rounded elbows:
    const rounded = routeDependencyArrows([
      { sourceId: 'A', targetId: 'C', fromX: 100, fromY: 50, toX: 400, toY: 200 },
      { sourceId: 'B', targetId: 'C', fromX: 200, fromY: 100, toX: 400, toY: 200 },
    ]);
    // Both have rounded elbows (Q commands)
    expect(rounded[0].path).toContain('Q');
    expect(rounded[1].path).toContain('Q');
    // Both end with rounded turn into target C
    expect(rounded[0].path.endsWith('Q 388 200, 394 200 H 400')).toBe(true);
    expect(rounded[1].path.endsWith('Q 388 200, 394 200 H 400')).toBe(true);
    // Neither arrow hops over the other
    expect(rounded[0].path).not.toContain('A ');
    expect(rounded[1].path).not.toContain('A ');

    // Coexists with backwards arrows:
    const mixed = route([
      { sourceId: 'F1', targetId: 'TF', fromX: 100, fromY: 50, toX: 400, toY: 200 },
      { sourceId: 'F2', targetId: 'TF', fromX: 200, fromY: 100, toX: 400, toY: 200 },
      { sourceId: 'B1', targetId: 'TB', fromX: 400, fromY: 250, toX: 100, toY: 350 },
    ]);
    const [f1, f2] = mixed.slice(0, 2).map((r) => verticals(r.path)[0]);
    expect(f1.x).toBe(388);
    expect(f2.x).toBe(388);
    // Backwards arrow still routes through lane
    const backH = horizontals(mixed[2].path);
    expect(backH.some((h) => h.y === 250 + ARROW_LANE_OFFSET)).toBe(true);
    expectNoUnrelatedVerticalOverlap(mixed);
  });
});

describe('crossing hops', () => {
  const R = ARROW_HOP_RADIUS;
  /** Straight arrow along one row: a pure horizontal run to cross */
  const across = (id: string, y: number, fromX = 50, toX = 400): DependencyArrowEdge => ({
    sourceId: `${id}-s`,
    targetId: `${id}-t`,
    fromX,
    fromY: y,
    toX,
    toY: y,
  });
  const arcs = (path: string) => path.match(/A [^A-Z]+/g) ?? [];

  /** Every y the path visits must move monotonically along the direction of each vertical run */
  function expectNoInvertedVerticals(path: string) {
    const pts = points(path);
    for (let i = 2; i < pts.length; i++) {
      const [p0, p1, p2] = [pts[i - 2], pts[i - 1], pts[i]];
      if (p0.x === p1.x && p1.x === p2.x) {
        expect(Math.sign(p1.y - p0.y) * Math.sign(p2.y - p1.y)).toBeGreaterThanOrEqual(0);
      }
    }
  }

  it('hops a downward vertical run to the right over a horizontal run it crosses', () => {
    const [down, line] = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      across('B', 106),
    ]);
    // Straight run 56 -> 156, hop centred on y = 106
    expect(down.path).toBe(
      `M 100 50 H 106 Q 112 50, 112 56 V ${106 - R} A ${R} ${R} 0 0 1 112 ${106 + R} V 156 Q 112 162, 118 162 H 300`,
    );
    // The line being crossed is untouched
    expect(line.path).toBe('M 50 106 H 400');
  });

  it('hops an upward vertical run with the opposite sweep so it still bulges to the right', () => {
    const [up] = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 162, toX: 300, toY: 50 },
      across('B', 106),
    ]);
    expect(up.path).toBe(
      `M 100 162 H 106 Q 112 162, 112 156 V ${106 + R} A ${R} ${R} 0 0 0 112 ${106 - R} V 56 Q 112 50, 118 50 H 300`,
    );
  });

  it('hops over the lane and entry runs of backwards arrows too', () => {
    const [back, cross] = routeDependencyArrows([
      { sourceId: 'S', targetId: 'T', fromX: 400, fromY: 50, toX: 100, toY: 218 },
      across('B', 150, 60, 500),
    ]);
    // Exit column x = 412 passes through the lane only at its end; entry column (88) crosses y = 150
    expect(arcs(back.path)).toHaveLength(1);
    expect(back.path).toContain(`V ${150 - R} A ${R} ${R} 0 0 1 88 ${150 + R}`);
    expect(arcs(cross.path)).toHaveLength(0);
  });

  it('emits a single hop when several arrows share a horizontal run at the same y', () => {
    const [down] = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      across('B', 106),
      across('C', 106, 60, 380),
    ]);
    expect(arcs(down.path)).toHaveLength(1);

    const hops = findHops([
      [
        { x: 112, y: 50 },
        { x: 112, y: 162 },
      ],
      [
        { x: 50, y: 106 },
        { x: 400, y: 106 },
      ],
      [
        { x: 60, y: 106 },
        { x: 380, y: 106 },
      ],
    ]);
    expect(hops[0]).toEqual([{ x: 112, y: 106 }]);
    expect(hops[1]).toEqual([]);
    expect(hops[2]).toEqual([]);
  });

  it('orders several hops along the direction of travel', () => {
    const [down, , , up] = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 218 },
      across('B', 90),
      across('C', 150),
      { sourceId: 'D', targetId: 'TD', fromX: 500, fromY: 218, toX: 700, toY: 50 },
    ]);
    expect(arcs(down.path)).toHaveLength(2);
    expect(down.path.indexOf(`V ${90 - R}`)).toBeLessThan(down.path.indexOf(`V ${150 - R}`));
    expect(arcs(up.path)).toHaveLength(0);

    const [upward] = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 218, toX: 300, toY: 50 },
      across('B', 90),
      across('C', 150),
    ]);
    expect(upward.path.indexOf(`V ${150 + R}`)).toBeLessThan(upward.path.indexOf(`V ${90 + R}`));
    expectNoInvertedVerticals(upward.path);
  });

  it('merges crossings closer than a hop is wide into one taller arc', () => {
    const [down] = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 218 },
      across('B', 100),
      across('C', 106),
    ]);
    // 6px apart is less than 2 * R + 2, so one half-ellipse covers y = 100 .. 106
    expect(arcs(down.path)).toEqual([`A ${R} ${3 + R} 0 0 1 112 ${106 + R} `]);
    expect(down.path).toContain(`V ${100 - R} A`);
    expectNoInvertedVerticals(down.path);

    // Exactly far enough apart keeps two separate hops
    const [apart] = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 218 },
      across('B', 100),
      across('C', 100 + 2 * R + 2),
    ]);
    expect(arcs(apart.path)).toHaveLength(2);
    expectNoInvertedVerticals(apart.path);
  });

  it('does not hop where a branch leaves a shared trunk', () => {
    const routed = routeDependencyArrows([
      { sourceId: 'A', targetId: 'T1', fromX: 100, fromY: 50, toX: 300, toY: 106 },
      { sourceId: 'A', targetId: 'T2', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      { sourceId: 'A', targetId: 'T3', fromX: 100, fromY: 50, toX: 300, toY: 218 },
    ]);
    // T1 and T2 branch off the trunk that T3 continues down, starting exactly on its column
    for (const r of routed) expect(r.path).not.toContain('A ');
  });

  it('does not hop where arrows merge into one target column or end on a vertical run', () => {
    const merged = routeDependencyArrows([
      { sourceId: 'S1', targetId: 'T', fromX: 400, fromY: 50, toX: 100, toY: 218 },
      { sourceId: 'S2', targetId: 'T', fromX: 420, fromY: 106, toX: 100, toY: 218 },
    ]);
    for (const r of merged) expect(r.path).not.toContain('A ');

    // A horizontal run that only reaches the vertical run (either end) is a junction, not a crossing
    const column = [
      { x: 112, y: 50 },
      { x: 112, y: 162 },
    ];
    const endsAt = (x1: number, x2: number) => [
      { x: x1, y: 106 },
      { x: x2, y: 106 },
    ];
    expect(findHops([column, endsAt(50, 112)])[0]).toEqual([]);
    expect(findHops([column, endsAt(112, 300)])[0]).toEqual([]);
    expect(findHops([column, endsAt(50, 113)])[0]).toEqual([]);
    expect(findHops([column, endsAt(50, 114)])[0]).toEqual([{ x: 112, y: 106 }]);
  });

  it('does not hop at the ends of a vertical run or over a run at the same level as its corners', () => {
    const column = [
      { x: 112, y: 50 },
      { x: 112, y: 162 },
    ];
    // Strictly inside in y only: runs at the endpoints themselves are not crossings
    const level = (y: number) => [
      { x: 50, y },
      { x: 300, y },
    ];
    expect(findHops([column, level(50)])[0]).toEqual([]);
    expect(findHops([column, level(162)])[0]).toEqual([]);
    expect(findHops([column, level(49)])[0]).toEqual([]);
    expect(findHops([column, level(106)])[0]).toHaveLength(1);
  });

  it('skips hops that would run into a rounded corner, without inverting the path', () => {
    const arrows = (y: number): DependencyArrowEdge[] => [
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      across('B', y),
    ];
    const plain = routeDependencyArrows([arrows(106)[0]])[0].path;
    // Rounded corners eat 6px at each end, leaving 56..156; a hop needs R + 1 spare on both sides
    for (const y of [52, 56, 60, 60.9, 151.1, 156, 160]) {
      const [down] = routeDependencyArrows(arrows(y));
      expect(down.path, `y=${y}`).toBe(plain);
    }
    for (const y of [61, 151]) {
      const [down] = routeDependencyArrows(arrows(y));
      expect(arcs(down.path), `y=${y}`).toHaveLength(1);
      expectNoInvertedVerticals(down.path);
    }

    // A run too short to fit a hop at all keeps its plain path
    const short = { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 66 };
    for (const y of [54, 58, 62]) {
      const [tight] = routeDependencyArrows([short, across('B', y)]);
      expect(tight.path, `y=${y}`).toBe(routeDependencyArrows([short])[0].path);
    }

    // Sharp corners leave the whole run available
    const [sharp] = routeDependencyArrows(
      [{ sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 66 }, across('B', 58)],
      { cornerRadius: 0 },
    );
    expect(sharp.path).toBe(`M 100 50 H 112 V ${58 - R} A ${R} ${R} 0 0 1 112 ${58 + R} V 66 H 300`);
  });

  it('keeps every hop clear of corners across a sweep of crossing heights', () => {
    for (let y = 50; y <= 220; y += 0.5) {
      for (const sourceY of [50, 218]) {
        const targetY = sourceY === 50 ? 218 : 50;
        const [a] = routeDependencyArrows([
          { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: sourceY, toX: 300, toY: targetY },
          across('B', y),
          across('C', y + 7),
        ]);
        expectNoInvertedVerticals(a.path);
        const pts = points(a.path);
        for (const p of pts) {
          expect(p.y).toBeGreaterThanOrEqual(50);
          expect(p.y).toBeLessThanOrEqual(218);
        }
      }
    }
  });

  it('leaves non-crossing arrows with no hops', () => {
    const routed = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      across('B', 250),
      { sourceId: 'C', targetId: 'TC', fromX: 500, fromY: 50, toX: 700, toY: 162 },
    ]);
    for (const r of routed) expect(r.path).not.toContain('A ');
  });

  it('crossing arrows keep source, target and offsets of the unhopped routing', () => {
    const edges: DependencyArrowEdge[] = [
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      across('B', 106),
    ];
    const [withHop] = routeDependencyArrows(edges);
    const [alone] = routeDependencyArrows([edges[0]]);
    expect(withHop.midXOffset).toBe(alone.midXOffset);
    expect(withHop.laneYOffset).toBe(alone.laneYOffset);
    expect(points(withHop.path)[0]).toEqual({ x: 100, y: 50 });
    expect(points(withHop.path).at(-1)).toEqual({ x: 300, y: 162 });
  });

  it('hops both converging forward arrows over an unrelated horizontal run that crosses their shared target trunk', () => {
    const edges: DependencyArrowEdge[] = [
      { sourceId: 'A', targetId: 'C', fromX: 100, fromY: 50, toX: 400, toY: 200 },
      { sourceId: 'B', targetId: 'C', fromX: 200, fromY: 100, toX: 400, toY: 200 },
      across('CROSS', 150, 50, 450),
    ];
    const routed = routeDependencyArrows(edges);
    // Both converging arrows share the vertical trunk at x = 388, crossing y = 150
    const aArcs = arcs(routed[0].path);
    const bArcs = arcs(routed[1].path);
    expect(aArcs).toHaveLength(1);
    expect(bArcs).toHaveLength(1);
    expect(aArcs[0]).toBe(`A ${R} ${R} 0 0 1 388 ${150 + R} `);
    expect(bArcs[0]).toBe(`A ${R} ${R} 0 0 1 388 ${150 + R} `);
    // The crossed line is flat
    expect(arcs(routed[2].path)).toHaveLength(0);
  });
});

describe('resolveDependencyEdges', () => {
  function task(id: string, blocks: string[] = [], overrides: Partial<Task> = {}): Task {
    return {
      id,
      uuid: `u-${id}`,
      title: id,
      description: '',
      due: '2026-05-10',
      startDate: null,
      priorityVal: 2,
      priority: 'High',
      status: 'Todo',
      statusType: 'unstarted',
      assignee: 'Alice',
      url: '',
      teamId: 't',
      blocks,
      blockedBy: [],
      progress: 0,
      totalChildren: 0,
      completedChildren: 0,
      ...overrides,
    };
  }
  const pairs = (edges: ReturnType<typeof resolveDependencyEdges>) => edges.map((e) => `${e.sourceId}->${e.targetId}`);

  it('keeps every relation as-is when nothing is hidden', () => {
    const edges = resolveDependencyEdges([task('A', ['B']), task('B'), task('C', ['B'])]);
    expect(pairs(edges)).toEqual(['A->B', 'C->B']);
    expect(edges[0].members).toEqual([{ sourceId: 'A', targetId: 'B' }]);
  });

  it('skips relations whose target is not in the list', () => {
    expect(resolveDependencyEdges([task('A', ['GONE'])])).toEqual([]);
  });

  it('rolls a hidden source up to its collapsed parent', () => {
    const tasks = [task('P'), task('P1', ['X']), task('X')];
    expect(pairs(resolveDependencyEdges(tasks, new Map([['P1', 'P']])))).toEqual(['P->X']);
  });

  it('rolls a hidden target up to its collapsed parent', () => {
    const tasks = [task('X', ['P1']), task('P'), task('P1')];
    expect(pairs(resolveDependencyEdges(tasks, new Map([['P1', 'P']])))).toEqual(['X->P']);
  });

  it('rolls both ends up independently', () => {
    const tasks = [task('P'), task('P1', ['Q1']), task('Q'), task('Q1')];
    const hidden = new Map([
      ['P1', 'P'],
      ['Q1', 'Q'],
    ]);
    expect(pairs(resolveDependencyEdges(tasks, hidden))).toEqual(['P->Q']);
  });

  it('merges relations that land on the same pair of bars into one arrow', () => {
    const tasks = [task('P'), task('P1', ['X']), task('P2', ['X']), task('X')];
    const edges = resolveDependencyEdges(
      tasks,
      new Map([
        ['P1', 'P'],
        ['P2', 'P'],
      ]),
    );
    expect(pairs(edges)).toEqual(['P->X']);
    expect(edges[0].members).toEqual([
      { sourceId: 'P1', targetId: 'X' },
      { sourceId: 'P2', targetId: 'X' },
    ]);
  });

  it('merges a rolled-up relation with an existing direct one', () => {
    const tasks = [task('P', ['X']), task('P1', ['X']), task('X')];
    const edges = resolveDependencyEdges(tasks, new Map([['P1', 'P']]));
    expect(pairs(edges)).toEqual(['P->X']);
    expect(edges[0].members).toHaveLength(2);
  });

  it('drops relations internal to a collapsed parent', () => {
    const tasks = [task('P', ['P1']), task('P1', ['P2']), task('P2', ['P']), task('X')];
    const hidden = new Map([
      ['P1', 'P'],
      ['P2', 'P'],
    ]);
    expect(resolveDependencyEdges(tasks, hidden)).toEqual([]);
  });

  it('flags an arrow as cross-project when any underlying relation involves an external task', () => {
    const tasks = [task('P'), task('P1', ['X']), task('P2', ['X']), task('X'), task('E', ['P1'], { isExternal: true })];
    const edges = resolveDependencyEdges(
      tasks,
      new Map([
        ['P1', 'P'],
        ['P2', 'P'],
      ]),
    );
    expect(edges.find((e) => e.sourceId === 'E')?.crossProject).toBe(true);
    expect(edges.find((e) => e.sourceId === 'P')?.crossProject).toBe(false);
  });

  it('flags an arrow as cross-project when two loaded primary tasks belong to distinct projects', () => {
    const tasks = [
      task('A1', ['B1'], { projectId: 'proj-a' }),
      task('A2', ['A1'], { projectId: 'proj-a' }),
      task('B1', [], { projectId: 'proj-b' }),
    ];
    const edges = resolveDependencyEdges(tasks);
    expect(edges.find((e) => e.sourceId === 'A1' && e.targetId === 'B1')?.crossProject).toBe(true);
    expect(edges.find((e) => e.sourceId === 'A2' && e.targetId === 'A1')?.crossProject).toBe(false);
  });
});

describe('schematic junction dots and hop suppression (IT-162)', () => {
  it('does not produce a hop when an arrow merges into a shared trunk with a continuing horizontal run', () => {
    // Arrow 0: Top->T drops vertically down column 388 from y = 50 to 200
    // Arrow 1: S->T runs horizontally from 100 to 388 at y = 120, then turns down column 388 to 200
    // Arrow 2: S->D runs horizontally from 100 through column 388 to 500 at y = 120
    const routes = [
      [
        { x: 388, y: 50 },
        { x: 388, y: 200 },
      ],
      [
        { x: 100, y: 120 },
        { x: 388, y: 120 },
        { x: 388, y: 200 },
      ],
      [
        { x: 100, y: 120 },
        { x: 500, y: 120 },
      ],
    ];
    const edges = [
      { sourceId: 'Top', targetId: 'T' },
      { sourceId: 'S', targetId: 'T' },
      { sourceId: 'S', targetId: 'D' },
    ];
    const hops = findHops(routes, edges);
    // Route 0 (Top->T) meets Route 2 (S->D) at (388, 120) where S->T joins the trunk.
    // They share a connected junction component at (388, 120), so no hop is produced.
    expect(hops[0]).toEqual([]);
    expect(hops[1]).toEqual([]);
    expect(hops[2]).toEqual([]);
  });

  it('does not produce a hop when arrows share a source and diverge from a shared trunk run', () => {
    // S->T leaves (100, 50) and turns down at (112, 50) to (112, 200)
    // S->Straight continues straight from (100, 50) past 112 to (300, 50)
    const routes = [
      [
        { x: 100, y: 50 },
        { x: 112, y: 50 },
        { x: 112, y: 200 },
      ],
      [
        { x: 100, y: 50 },
        { x: 300, y: 50 },
      ],
    ];
    const edges = [
      { sourceId: 'S', targetId: 'T' },
      { sourceId: 'S', targetId: 'Straight' },
    ];
    const hops = findHops(routes, edges);
    expect(hops[0]).toEqual([]);
    expect(hops[1]).toEqual([]);
  });

  it('splits continuing straight arrow early on mixed fan-out + shared-target trunk so no 4-way intersection forms', () => {
    // Top -> T (fromX: 100, fromY: 50, toX: 400, toY: 200)
    // S -> T   (fromX: 100, fromY: 120, toX: 400, toY: 200)
    // S -> D   (fromX: 100, fromY: 120, toX: 600, toY: 120)
    // Top->T and S->T merge on target trunk at x = 388.
    // Instead of running S->D straight through (388, 120) and forming a 4-way intersection,
    // S->D branches early near S into the opposite row-gap lane (y = 102) and Top->T hops over it.
    const routed = routeDependencyArrows([
      { sourceId: 'Top', targetId: 'T', fromX: 100, fromY: 50, toX: 400, toY: 200 },
      { sourceId: 'S', targetId: 'T', fromX: 100, fromY: 120, toX: 400, toY: 200 },
      { sourceId: 'S', targetId: 'D', fromX: 100, fromY: 120, toX: 600, toY: 120 },
    ]);

    // Top->T hops over S->D's early-split lane at (388, 102), while S->T merges cleanly at (388, 120)
    expect(routed[0].path).toContain('A 4 4 0 0 1 388 106');
    expect(routed[1].path).not.toContain('A ');
    expect(routed[2].path).not.toContain('A ');

    // 3-way merge junction at (388, 120) and 3-way branch junction at (112, 120), no 4-way intersection
    expect(routed[0].junctions).toContainEqual({ x: 388, y: 120 });
    expect(routed[1].junctions).toContainEqual({ x: 388, y: 120 });
    expect(routed[1].junctions).toContainEqual({ x: 112, y: 120 });
    expect(routed[2].junctions).toEqual([{ x: 112, y: 120 }]);
  });

  it('does NOT emit junction dots on pure single-arrow elbows', () => {
    const [alone] = routeDependencyArrows([
      { sourceId: 'A', targetId: 'B', fromX: 100, fromY: 50, toX: 300, toY: 150 },
    ]);
    expect(alone.junctions).toEqual([]);
  });

  it('emits hop arcs and NO junction dots for unrelated crossings', () => {
    const routed = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 200 },
      { sourceId: 'B', targetId: 'TB', fromX: 50, fromY: 110, toX: 400, toY: 110 },
    ]);
    // Arrow A hops over B at (112, 110)
    expect(routed[0].path).toContain('A ');
    expect(routed[1].path).not.toContain('A ');

    // Neither arrow has junction dots
    expect(routed[0].junctions).toEqual([]);
    expect(routed[1].junctions).toEqual([]);
  });

  it('emits junction dots where forward arrows converge into a shared target trunk, but not at the final elbow into target', () => {
    const routed = routeDependencyArrows([
      { sourceId: 'A', targetId: 'T', fromX: 100, fromY: 50, toX: 400, toY: 200 },
      { sourceId: 'B', targetId: 'T', fromX: 200, fromY: 100, toX: 400, toY: 200 },
    ]);
    // Shared target trunk is at x = 388.
    // B->T enters column 388 at y = 100, merging into A->T's vertical run (50..200).
    // Junction at (388, 100).
    // The final turn into T at (388, 200) is a 2-segment elbow shared by both, NOT a 3+ direction junction.
    expect(routed[0].junctions).toEqual([{ x: 388, y: 100 }]);
    expect(routed[1].junctions).toEqual([{ x: 388, y: 100 }]);
  });

  it('emits junction dots where forward arrows branch off a shared source trunk', () => {
    const routed = routeDependencyArrows([
      { sourceId: 'S', targetId: 'T1', fromX: 100, fromY: 50, toX: 300, toY: 100 },
      { sourceId: 'S', targetId: 'T2', fromX: 100, fromY: 50, toX: 300, toY: 200 },
    ]);
    // Both leave (100, 50) and turn at x = 112 down.
    // At y = 100, S->T1 turns right into T1, while S->T2 continues down to y = 200.
    // T-junction at (112, 100).
    // (112, 50) is only 2 directions (left and down), so no junction dot.
    // (112, 200) is only 2 directions (up and right), so no junction dot.
    expect(routed[0].junctions).toEqual([{ x: 112, y: 100 }]);
    expect(routed[1].junctions).toEqual([{ x: 112, y: 100 }]);
  });

  it('emits junction dots for backwards shared-entry and shared-exit junctions', () => {
    // Shared entry column into target T:
    const intoTarget = routeDependencyArrows([
      { sourceId: 'S1', targetId: 'T', fromX: 400, fromY: 50, toX: 100, toY: 250 },
      { sourceId: 'S2', targetId: 'T', fromX: 400, fromY: 120, toX: 100, toY: 250 },
    ]);
    // Both share entry column x = 88.
    // S1 lane is at 68 (50 + 18); S2 lane is at 138 (120 + 18).
    // S1 drops down x = 88 from y = 68 to 250.
    // S2 runs along lane y = 138 and joins column 88, then drops to 250.
    // Merge junction at (88, 138).
    expect(intoTarget[0].junctions).toEqual([{ x: 88, y: 138 }]);
    expect(intoTarget[1].junctions).toEqual([{ x: 88, y: 138 }]);

    // Shared lane branching into different entry columns from same source:
    const fromSource = routeDependencyArrows([
      { sourceId: 'S', targetId: 'T1', fromX: 400, fromY: 50, toX: 200, toY: 200 },
      { sourceId: 'S', targetId: 'T2', fromX: 400, fromY: 50, toX: 100, toY: 250 },
    ]);
    // Both share exit column x = 412 and lane y = 68 (50 + 18).
    // T1 entry is at x = 188; T2 entry is at x = 88.
    // At x = 188 on lane y = 68, S->T1 turns down into T1, while S->T2 continues along lane to x = 88.
    // Branch junction at (188, 68).
    expect(fromSource[0].junctions).toEqual([{ x: 188, y: 68 }]);
    expect(fromSource[1].junctions).toEqual([{ x: 188, y: 68 }]);
  });

  it('findJunctions returns junction details with arrow indices', () => {
    const routes = [
      [
        { x: 100, y: 50 },
        { x: 388, y: 50 },
        { x: 388, y: 200 },
        { x: 400, y: 200 },
      ],
      [
        { x: 200, y: 100 },
        { x: 388, y: 100 },
        { x: 388, y: 200 },
        { x: 400, y: 200 },
      ],
    ];
    const edges = [
      { sourceId: 'A', targetId: 'T' },
      { sourceId: 'B', targetId: 'T' },
    ];
    const junctions = findJunctions(routes, edges);
    expect(junctions).toEqual([
      {
        x: 388,
        y: 100,
        arrowIndices: [0, 1],
      },
    ]);
  });

  it('hops both converging arrows over an intermediate row crossing and emits no junction dot', () => {
    // Top -> T (fromX: 100, fromY: 50, toX: 400, toY: 250)
    // S -> T   (fromX: 100, fromY: 100, toX: 400, toY: 250)
    // S -> D   (fromX: 100, fromY: 100, toX: 600, toY: 150)
    // S->D turns earliest at x = 112 down to y = 150, then runs horizontally to 600 across column 388.
    // S->T splits early at x = 106 into lane y = 118, crossing x = 112 cleanly before turning down x = 388.
    // Top->T and S->T converge at (388, 118) and both drop down column 388 through y = 150.
    const routed = routeDependencyArrows([
      { sourceId: 'Top', targetId: 'T', fromX: 100, fromY: 50, toX: 400, toY: 250 },
      { sourceId: 'S', targetId: 'T', fromX: 100, fromY: 100, toX: 400, toY: 250 },
      { sourceId: 'S', targetId: 'D', fromX: 100, fromY: 100, toX: 600, toY: 150 },
    ]);

    // Both Top->T and S->T hop over S->D at y = 150 (shared trunk does not tear!)
    expect(routed[0].path).toContain('A 4 4 0 0 1 388 154');
    expect(routed[1].path).toContain('A 4 4 0 0 1 388 154');
    // S->D hops over S->T's early-split lane at (112, 118)
    expect(routed[2].path).toContain('A 4 4 0 0 1 112 122');

    // No junction dot at (388, 150)
    expect(routed[0].junctions?.some((j) => j.x === 388 && j.y === 150)).toBe(false);
    expect(routed[1].junctions?.some((j) => j.x === 388 && j.y === 150)).toBe(false);
    expect(routed[2].junctions?.some((j) => j.x === 388 && j.y === 150)).toBe(false);

    // Merge junction at (388, 118) and early branch junction at (106, 100)
    expect(routed[0].junctions).toEqual([{ x: 388, y: 118 }]);
    expect(routed[1].junctions).toEqual([
      { x: 106, y: 100 },
      { x: 388, y: 118 },
    ]);
    expect(routed[2].junctions).toEqual([{ x: 106, y: 100 }]);
  });

  it('hops over an unrelated crossing at a merge point and excludes it from the junction', () => {
    // Top->T and S->T merge at (388, 120)
    // U->V crosses horizontally at y = 120 from 50 to 600
    const routed = routeDependencyArrows([
      { sourceId: 'Top', targetId: 'T', fromX: 100, fromY: 50, toX: 400, toY: 200 },
      { sourceId: 'S', targetId: 'T', fromX: 100, fromY: 120, toX: 400, toY: 200 },
      { sourceId: 'U', targetId: 'V', fromX: 50, fromY: 120, toX: 600, toY: 120 },
    ]);

    // Top->T drops down column 388 across U->V's line at y = 120, so it must hop over U->V
    expect(routed[0].path).toContain('A 4 4 0 0 1 388 124');

    // U->V is not part of the junction at (388, 120)
    expect(routed[0].junctions).toEqual([{ x: 388, y: 120 }]);
    expect(routed[1].junctions).toEqual([{ x: 388, y: 120 }]);
    expect(routed[2].junctions).toEqual([]);
  });
});

describe('early source split and zero 4-way intersections (IT-175)', () => {
  function assertNoFourWayJunctions(routed: ReturnType<typeof routeDependencyArrows>) {
    // Reconstruct orthogonal waypoints from each SVG path and verify no physically connected
    // junction component (sharing source/target AND at least one incident direction) has 4 directions.
    const rawRoutes = routed.map((r) => points(r.path));
    // Verify findJunctions reports zero 4-way components directly, and also check raw non-hop intersections
    const junctions = findJunctions(rawRoutes, routed);
    for (const j of junctions) {
      const dirs = new Set<string>();
      for (const idx of j.arrowIndices) {
        const pts = rawRoutes[idx];
        for (let k = 1; k < pts.length; k++) {
          const a = pts[k - 1];
          const b = pts[k];
          if (Math.abs(a.y - b.y) < 0.2 && Math.abs(a.y - j.y) < 0.2) {
            const minX = Math.min(a.x, b.x);
            const maxX = Math.max(a.x, b.x);
            if (minX < j.x - 0.2 && j.x <= maxX + 0.2) dirs.add('left');
            if (minX - 0.2 <= j.x && j.x < maxX - 0.2) dirs.add('right');
          } else if (Math.abs(a.x - b.x) < 0.2 && Math.abs(a.x - j.x) < 0.2) {
            const minY = Math.min(a.y, b.y);
            const maxY = Math.max(a.y, b.y);
            if (minY < j.y - 0.2 && j.y <= maxY + 0.2) dirs.add('up');
            if (minY - 0.2 <= j.y && j.y < maxY - 0.2) dirs.add('down');
          }
        }
      }
      expect(dirs.size, `4-way junction at (${j.x}, ${j.y})`).toBeLessThan(4);
    }
  }

  it('splits multi-target fan-out rows early into row-gap lanes while keeping target trunks intact (IT-175 topology)', () => {
    // Rows 2..7 each block both Create (x=300, y=350) and DevPkg (x=600, y=450)
    const rows = [
      { id: 'R2', fromX: 100, fromY: 50 },
      { id: 'R3', fromX: 120, fromY: 94 },
      { id: 'R4', fromX: 110, fromY: 138 },
      { id: 'R5', fromX: 140, fromY: 182 },
      { id: 'R6', fromX: 130, fromY: 226 },
      { id: 'R7', fromX: 150, fromY: 270 },
    ];
    const edges: DependencyArrowEdge[] = [];
    for (const r of rows) {
      edges.push({ sourceId: r.id, targetId: 'Create', fromX: r.fromX, fromY: r.fromY, toX: 300, toY: 350 });
      edges.push({ sourceId: r.id, targetId: 'DevPkg', fromX: r.fromX, fromY: r.fromY, toX: 600, toY: 450 });
    }

    const routed = routeDependencyArrows(edges);
    assertNoFourWayJunctions(routed);

    for (let i = 0; i < rows.length; i++) {
      const toCreate = routed[i * 2];
      const toDevPkg = routed[i * 2 + 1];
      // Earliest target (Create) converges on Create's target trunk at x = 288 along row centerline
      const createPts = points(toCreate.path);
      expect(createPts.every((p) => p.y === rows[i].fromY || p.x >= 288 - ARROW_CORNER_RADIUS)).toBe(true);
      expect(verticals(toCreate.path).at(-1)!.x).toBe(288);

      // Continuing target (DevPkg) splits early near fromX into row-gap lane (fromY + 18) and converges at x = 588
      const devVerts = verticals(toDevPkg.path);
      expect(devVerts.length).toBeGreaterThanOrEqual(2);
      expect(devVerts[0].x).toBe(rows[i].fromX + ARROW_STUB);
      expect(devVerts.at(-1)!.x).toBe(588);
      // Horizontal run across x = 288 sits in the row-gap lane (fromY + 18), never on fromY
      const devHorizAcross288 = horizontals(toDevPkg.path).find((h) => h.x1 < 288 && h.x2 > 288);
      expect(devHorizAcross288?.y).toBe(rows[i].fromY + ARROW_LANE_OFFSET);
    }

    // Create's trunk hops over the continuing row-gap lanes of rows 2..6
    expect(routed[0].path.match(/A /g)?.length ?? 0).toBeGreaterThanOrEqual(5);
  });

  it('prevents 4-way intersections on 3-target chains where an upper row also feeds the middle target', () => {
    // T1 (toX=250), T2 (toX=400), T3 (toX=600) each have 2+ incoming arrows so they form target trunks at 238, 388, 588.
    // R1 feeds T1, T2, T3; R2 feeds T1, T2, T3.
    const routed = routeDependencyArrows([
      { sourceId: 'R1', targetId: 'T1', fromX: 100, fromY: 50, toX: 250, toY: 200 },
      { sourceId: 'R1', targetId: 'T2', fromX: 100, fromY: 50, toX: 400, toY: 250 },
      { sourceId: 'R1', targetId: 'T3', fromX: 100, fromY: 50, toX: 600, toY: 300 },
      { sourceId: 'R2', targetId: 'T1', fromX: 100, fromY: 100, toX: 250, toY: 200 },
      { sourceId: 'R2', targetId: 'T2', fromX: 100, fromY: 100, toX: 400, toY: 250 },
      { sourceId: 'R2', targetId: 'T3', fromX: 100, fromY: 100, toX: 600, toY: 300 },
    ]);

    assertNoFourWayJunctions(routed);
    // R2->T2 and R2->T3 use distinct row-gap lanes so (388, laneY) is strictly a 3-way T-junction
    const r2T2Lane = horizontals(routed[4].path).find((h) => h.x2 === 388)?.y;
    const r2T3Lane = horizontals(routed[5].path).find((h) => h.x1 < 388 && h.x2 > 388)?.y;
    expect(r2T2Lane).toBeDefined();
    expect(r2T3Lane).toBeDefined();
    expect(r2T2Lane).not.toBe(r2T3Lane);
  });

  it('staggers above and below early split columns from one source so (splitX, fromY) never becomes 4-way', () => {
    // Give Early, LateAbove, LateBelow 2+ incoming arrows so each has its own target trunk (238, 388, 488)
    const routed = routeDependencyArrows([
      { sourceId: 'Other', targetId: 'Early', fromX: 50, fromY: 10, toX: 250, toY: 250 },
      { sourceId: 'Other', targetId: 'LateAbove', fromX: 50, fromY: 10, toX: 400, toY: 50 },
      { sourceId: 'Other', targetId: 'LateBelow', fromX: 50, fromY: 10, toX: 500, toY: 300 },
      { sourceId: 'S', targetId: 'Early', fromX: 100, fromY: 150, toX: 250, toY: 250 },
      { sourceId: 'S', targetId: 'LateAbove', fromX: 100, fromY: 150, toX: 400, toY: 50 },
      { sourceId: 'S', targetId: 'LateBelow', fromX: 100, fromY: 150, toX: 500, toY: 300 },
    ]);

    assertNoFourWayJunctions(routed);
    const aboveSplitX = verticals(routed[4].path)[0].x;
    const belowSplitX = verticals(routed[5].path)[0].x;
    expect(aboveSplitX).not.toBe(belowSplitX);
  });

  it('handles tight horizontal gaps where earliestTurnX - fromX < 10 without crossing (earliestTurnX, fromY)', () => {
    // Tight gap: T1 has 2 incoming arrows with B->T1 at 100->118, so T1's target trunk is at 106 (< 10px from fromX = 100)
    // T2 has 2 incoming arrows with target trunk at 388.
    const routed = routeDependencyArrows([
      { sourceId: 'Other', targetId: 'T1', fromX: 50, fromY: 50, toX: 118, toY: 200 },
      { sourceId: 'Other', targetId: 'T2', fromX: 50, fromY: 50, toX: 400, toY: 250 },
      { sourceId: 'S', targetId: 'T1', fromX: 100, fromY: 100, toX: 118, toY: 200 },
      { sourceId: 'S', targetId: 'T2', fromX: 100, fromY: 100, toX: 400, toY: 250 },
    ]);

    assertNoFourWayJunctions(routed);
    const t2Verts = verticals(routed[3].path);
    expect(t2Verts.length).toBeGreaterThanOrEqual(2);
    expect(t2Verts[0].x).toBeGreaterThan(100);
    expect(t2Verts[0].x).toBeLessThan(106);
    expect(t2Verts.at(-1)!.x).toBe(388);
  });
});
