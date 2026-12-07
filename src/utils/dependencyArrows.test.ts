import { describe, expect, it } from 'vitest';
import type { Task } from '@/types';
import {
  ARROW_DIRECT_MIN_GAP,
  ARROW_LANE_MAX_DEVIATION,
  ARROW_LANE_MAX_STEPS,
  ARROW_LANE_OFFSET,
  ARROW_LANE_STAGGER_STEP,
  ARROW_STAGGER_STEP,
  ENTRY_STUB,
  EXIT_STUB,
  buildArrowGeometry,
  buildArrowPath,
  buildBarRectIndex,
  isValidBarRect,
  resolveBarPair,
  resolveDependencyEdges,
  routeDependencyArrows,
  type ArrowEndpoints,
  type BarRect,
  type DependencyArrowEdge,
  type ObstacleRect,
} from './dependencyArrows';
import { BAR_HEIGHT, ROW_HEIGHT } from './ganttLayout';

/**
 * How far a highlighted bar's ring reaches past the bar: `ring-2 ring-offset-1` in GanttRow.tsx.
 */
const HIGHLIGHT_RING = 3;

/** Longest arrowhead footprint, in px (3px tip gap + 7px triangle) */
const ARROW_HEAD = 10;

function at<T>(arr: readonly T[], idx: number): T {
  const item = arr.at(idx);
  if (item === undefined) {
    throw new Error(`Expected element at index ${String(idx)} (length ${String(arr.length)})`);
  }
  return item;
}

/** Every x and y coordinate referenced by a path, in order */
function points(path: string): { x: number; y: number }[] {
  const result: { x: number; y: number }[] = [];
  let x = 0;
  let y = 0;
  for (const cmd of path.trim().split(/\s(?=[MHVLQA])/)) {
    const [op, ...args] = cmd.split(/\s+/);
    if (op === 'M' || op === 'L') {
      [x = 0, y = 0] = args.map(Number);
      result.push({ x, y });
    } else if (op === 'H') {
      x = Number(args[0]);
      result.push({ x, y });
    } else if (op === 'V') {
      y = Number(args[0]);
      result.push({ x, y });
    } else if (op === 'Q') {
      const nums = args.join(' ').replace(/,/g, ' ').trim().split(/\s+/).map(Number);
      result.push({ x: nums[0] ?? 0, y: nums[1] ?? 0 });
      x = nums[2] ?? 0;
      y = nums[3] ?? 0;
      result.push({ x, y });
    } else if (op === 'A') {
      x = Number(args[5]);
      y = Number(args[6]);
      result.push({ x, y });
    }
  }
  return result;
}

/** Vertical runs (same x, different y) of a path routed with sharp corners */
function verticals(path: string): { x: number; y1: number; y2: number }[] {
  const pts = points(path);
  const result: { x: number; y1: number; y2: number }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const cur = pts[i];
    const prev = pts[i - 1];
    if (cur && prev && cur.x === prev.x && cur.y !== prev.y) {
      result.push({ x: cur.x, y1: Math.min(cur.y, prev.y), y2: Math.max(cur.y, prev.y) });
    }
  }
  return result;
}

function horizontals(path: string): { y: number; x1: number; x2: number }[] {
  const pts = points(path);
  const result: { y: number; x1: number; x2: number }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const cur = pts[i];
    const prev = pts[i - 1];
    if (cur && prev && cur.y === prev.y && cur.x !== prev.x) {
      result.push({ y: cur.y, x1: Math.min(cur.x, prev.x), x2: Math.max(cur.x, prev.x) });
    }
  }
  return result;
}

const route = (arrows: DependencyArrowEdge[], options?: Parameters<typeof routeDependencyArrows>[1]) =>
  routeDependencyArrows(arrows, { cornerRadius: 0, ...options });

/**
 * Asserts the layout invariant: two vertical runs may only sit on top of each other when their
 * arrows share a source or a target.
 */
function expectNoUnrelatedVerticalOverlap(routed: ReturnType<typeof route>) {
  for (let i = 0; i < routed.length; i++) {
    for (let j = i + 1; j < routed.length; j++) {
      const a = routed[i];
      const b = routed[j];
      if (!a || !b) continue;
      if (a.sourceId === b.sourceId || a.targetId === b.targetId) continue;
      for (const va of verticals(a.path)) {
        for (const vb of verticals(b.path)) {
          const overlap = Math.min(va.y2, vb.y2) - Math.max(va.y1, vb.y1);
          if (overlap > 2) {
            expect(
              Math.abs(va.x - vb.x),
              `${a.sourceId}->${a.targetId} (x=${String(va.x)}) vs ${b.sourceId}->${b.targetId} (x=${String(vb.x)})`,
            ).toBeGreaterThanOrEqual(ARROW_STAGGER_STEP - 1);
          }
        }
      }
    }
  }
}

describe('buildArrowPath', () => {
  const forward: ArrowEndpoints = { fromX: 100, fromY: 50, toX: 300, toY: 94 };

  it('draws a straight line between bars on the same row when dx >= 22', () => {
    const path = buildArrowPath({ fromX: 100, fromY: 50, toX: 300, toY: 50 });
    expect(path).toBe('M 100 50 H 300');
  });

  it('turns close to the source bar (EXIT_STUB = 10) with rounded elbows for forward dependencies', () => {
    const path = buildArrowPath(forward);
    // Turns near source at fromX + EXIT_STUB = 110
    // Corner 1: (110 - 5, 50) -> Q 110 50, 110 55 (10px stub clamps corner radius to 10/2 = 5)
    // Corner 2: (110, 94 - 6) -> Q 110 94, 116 94
    expect(path).toBe('M 100 50 H 105 Q 110 50, 110 55 V 88 Q 110 94, 116 94 H 300');

    const sharp = buildArrowPath(forward, { cornerRadius: 0 });
    expect(sharp).toBe('M 100 50 H 110 V 94 H 300');
  });

  it('dynamically clamps corner radius on short segments so corners never invert or overshoot', () => {
    // Vertical distance is only 8px (< 2 * ARROW_CORNER_RADIUS = 12px)
    // Each corner radius is clamped to 8 / 2 = 4px
    const tightVertical = buildArrowPath({ fromX: 100, fromY: 50, toX: 300, toY: 58 });
    expect(tightVertical).toBe('M 100 50 H 106 Q 110 50, 110 54 Q 110 58, 114 58 H 300');

    // Compact gutter gap (dx = 18 < 22): exits +10 (to 110), steps 4px in divider (to 106), enters +12 (to 118)
    const compactGap = buildArrowPath({ fromX: 100, fromY: 50, toX: 118, toY: 94 });
    // Horizontal gutter run length = 4px => radius clamped to 4 / 2 = 2px
    expect(compactGap).toContain('Q 110 70, 108 70 Q 106 70, 106 72');
  });

  it('routes around through the row-divider lane beside the source row when the target starts first', () => {
    const path = buildArrowPath({ fromX: 300, fromY: 50, toX: 100, toY: 94 });
    expect(path).toContain('M 300 50');
    expect(path).toContain('H 100');
    expect(path.match(/Q/g)?.length).toBe(4);

    const sharp = buildArrowPath({ fromX: 300, fromY: 50, toX: 100, toY: 94 }, { cornerRadius: 0 });
    expect(sharp).toBe(`M 300 50 H 310 V ${String(50 + ARROW_LANE_OFFSET)} H 88 V 94 H 100`);
  });

  it('puts the lane on the side the target is on, so it never runs along another row', () => {
    const below = buildArrowPath({ fromX: 300, fromY: 150, toX: 100, toY: 262 }, { cornerRadius: 0 });
    const above = buildArrowPath({ fromX: 300, fromY: 150, toX: 100, toY: 38 }, { cornerRadius: 0 });
    expect(points(below).some((p) => p.y === 150 + ARROW_LANE_OFFSET)).toBe(true);
    expect(points(above).some((p) => p.y === 150 - ARROW_LANE_OFFSET)).toBe(true);
    expect(points(below).some((p) => p.y === 206)).toBe(false);
    expect(points(above).some((p) => p.y === 94)).toBe(false);
  });

  it('offsets the lane below the row when a dependency doubles back within one row', () => {
    const fromY = 50;
    const path = buildArrowPath({ fromX: 300, fromY, toX: 100, toY: fromY }, { cornerRadius: 0 });
    expect(points(path).some((p) => p.y === fromY + ARROW_LANE_OFFSET)).toBe(true);
  });

  it('separates EXIT_STUB (10) and ENTRY_STUB (12) with continuous compact-step transition below 22px', () => {
    expect(EXIT_STUB).toBe(10);
    expect(ENTRY_STUB).toBe(12);
    expect(ARROW_DIRECT_MIN_GAP).toBe(22);

    // At dx = 22: 3-segment Z-shape with exact EXIT_STUB = 10 and ENTRY_STUB = 12
    expect(
      buildArrowPath({ fromX: 100, fromY: 50, toX: 100 + ARROW_DIRECT_MIN_GAP, toY: 90 }, { cornerRadius: 0 }),
    ).toBe('M 100 50 H 110 V 90 H 122');

    // At dx = 21 (just below 22): compact gutter step through row divider (y = 70), no edge hugging
    expect(buildArrowPath({ fromX: 100, fromY: 50, toX: 121, toY: 90 }, { cornerRadius: 0 })).toBe(
      'M 100 50 H 110 V 70 H 109 V 90 H 121',
    );

    // 12 <= dx < 22 clearance: previously hugged source edge (toX - 12 near fromX); now always clears EXIT_STUB and ENTRY_STUB
    for (let gap = 0; gap < ARROW_DIRECT_MIN_GAP; gap++) {
      const path = buildArrowPath({ fromX: 100, fromY: 50, toX: 100 + gap, toY: 90 }, { cornerRadius: 0 });
      const pts = points(path);
      expect(pts, `gap=${String(gap)}`).toHaveLength(6);
      // Exits >= EXIT_STUB right of source bar
      expect(at(pts, 1).x - 100, `gap=${String(gap)}`).toBe(EXIT_STUB);
      // Travels in row-divider gutter
      expect(at(pts, 2).y, `gap=${String(gap)}`).toBe(50 + ROW_HEIGHT / 2);
      // Enters >= ENTRY_STUB left of target bar
      expect(100 + gap - at(pts, 4).x, `gap=${String(gap)}`).toBe(ENTRY_STUB);
    }

    // For dx >= 22: Z-shape never travels left of source and always enters with >= ENTRY_STUB
    for (let gap = ARROW_DIRECT_MIN_GAP; gap <= 40; gap++) {
      const pts = points(buildArrowPath({ fromX: 100, fromY: 50, toX: 100 + gap, toY: 90 }, { cornerRadius: 0 }));
      expect(pts, `gap=${String(gap)}`).toHaveLength(4);
      expect(Math.min(...pts.map((p) => p.x))).toBe(100);
      expect(100 + gap - at(pts, -2).x).toBeGreaterThanOrEqual(ENTRY_STUB);
    }
  });

  it('leaves room for the arrowhead on the final approach of every route', () => {
    const cases: ArrowEndpoints[] = [
      { fromX: 100, fromY: 50, toX: 400, toY: 90 },
      { fromX: 100, fromY: 50, toX: 122, toY: 90 },
      { fromX: 100, fromY: 50, toX: 114, toY: 90 },
      { fromX: 300, fromY: 50, toX: 100, toY: 90 },
      { fromX: 100, fromY: 50, toX: 105, toY: 50 },
    ];
    for (const endpoints of cases) {
      const pts = points(buildArrowPath(endpoints, { cornerRadius: 0 }));
      const approach = Math.abs(at(pts, -1).x - at(pts, -2).x);
      expect(approach).toBeGreaterThanOrEqual(ARROW_HEAD);
    }
  });

  it('centers primary gutter lane on the row divider (±ROW_HEIGHT/2) clear of bars and highlight rings', () => {
    expect(ARROW_LANE_OFFSET).toBe(ROW_HEIGHT / 2);
    expect(ARROW_LANE_OFFSET).toBeGreaterThan(BAR_HEIGHT / 2);
    expect(ARROW_LANE_OFFSET).toBeLessThan(ROW_HEIGHT - BAR_HEIGHT / 2);
    expect(ARROW_LANE_OFFSET - BAR_HEIGHT / 2).toBeGreaterThanOrEqual(HIGHLIGHT_RING + 1);
  });

  it("keeps every staggered lane short of the adjacent rows' bars", () => {
    expect(ARROW_LANE_MAX_STEPS).toBeGreaterThanOrEqual(1);
    const maxOffset = ARROW_LANE_OFFSET + ARROW_LANE_MAX_STEPS * ARROW_LANE_STAGGER_STEP;
    const minOffset = ARROW_LANE_OFFSET - ARROW_LANE_MAX_STEPS * ARROW_LANE_STAGGER_STEP;
    expect(maxOffset).toBeLessThanOrEqual(ROW_HEIGHT - BAR_HEIGHT / 2 - 2);
    expect(minOffset).toBeGreaterThanOrEqual(BAR_HEIGHT / 2 + 2);
  });

  it('never staggers lanes beyond the row gap, even with more overlapping lanes than tracks', () => {
    const arrows = Array.from({ length: ARROW_LANE_MAX_STEPS * 2 + 5 }, (_, i) => ({
      sourceId: `S${String(i)}`,
      targetId: `T${String(i)}`,
      fromX: 400 - i * 20,
      fromY: 50,
      toX: 100 - i * 10,
      toY: 50 + ROW_HEIGHT * (i + 1),
    }));
    for (const r of routeDependencyArrows(arrows)) {
      expect(Math.abs(r.laneYOffset)).toBeLessThanOrEqual(ARROW_LANE_MAX_DEVIATION);
    }
  });

  it('starts on the source and ends on the target with horizontal final approach', () => {
    for (const endpoints of [forward, { fromX: 300, fromY: 50, toX: 100, toY: 94 }]) {
      const pts = points(buildArrowPath(endpoints));
      expect(pts[0]).toEqual({ x: endpoints.fromX, y: endpoints.fromY });
      expect(pts[pts.length - 1]).toEqual({ x: endpoints.toX, y: endpoints.toY });
      expect(buildArrowPath(endpoints).endsWith(`H ${String(endpoints.toX)}`)).toBe(true);
    }
  });
});

describe('routeDependencyArrows', () => {
  it('combines arrows with the same source to exit along the exact same trunk and turn', () => {
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-2', fromX: 100, fromY: 50, toX: 300, toY: 94 },
      { sourceId: 'task-1', targetId: 'task-3', fromX: 100, fromY: 50, toX: 400, toY: 150 },
    ];
    const routed = routeDependencyArrows(arrows);
    expect(routed).toHaveLength(2);
    expect(at(routed, 0).midXOffset).toBe(0);
    expect(at(routed, 1).midXOffset).toBe(0);
    expect(at(routed, 0).path.startsWith('M 100 50 H 105 Q 110 50, 110 55')).toBe(true);
    expect(at(routed, 1).path.startsWith('M 100 50 H 105 Q 110 50, 110 55')).toBe(true);
  });

  it('never emits PCB jump-hop arcs or junction dots', () => {
    const routed = routeDependencyArrows([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 170 },
      { sourceId: 'B', targetId: 'TB', fromX: 50, fromY: 110, toX: 400, toY: 110 },
      { sourceId: 'C', targetId: 'TA', fromX: 150, fromY: 90, toX: 300, toY: 170 },
    ]);
    for (const r of routed) {
      expect(r.path).not.toContain(' A ');
      expect((r as Record<string, unknown>)['junctions']).toBeUndefined();
    }
  });

  it('converges arrows with the same destination onto the exact same horizontal final approach', () => {
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-3', fromX: 100, fromY: 50, toX: 400, toY: 150 },
      { sourceId: 'task-2', targetId: 'task-3', fromX: 200, fromY: 100, toX: 400, toY: 150 },
    ];
    const routed = routeDependencyArrows(arrows);
    expect(routed).toHaveLength(2);
    expect(at(routed, 0).path.endsWith('H 400')).toBe(true);
    expect(at(routed, 1).path.endsWith('H 400')).toBe(true);
  });

  it('staggers vertical tracks of unrelated arrows that share the same midX column and overlap vertically', () => {
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-2', fromX: 100, fromY: 50, toX: 300, toY: 150 },
      { sourceId: 'task-3', targetId: 'task-4', fromX: 100, fromY: 80, toX: 300, toY: 200 },
    ];
    const routed = routeDependencyArrows(arrows);
    expect(routed).toHaveLength(2);
    expect(at(routed, 0).midXOffset).not.toBe(at(routed, 1).midXOffset);
    expect(Math.abs(at(routed, 0).midXOffset - at(routed, 1).midXOffset)).toBeGreaterThanOrEqual(ARROW_STAGGER_STEP);
  });

  it('does not stagger arrows when vertical spans do not overlap', () => {
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-2', fromX: 100, fromY: 50, toX: 300, toY: 100 },
      { sourceId: 'task-3', targetId: 'task-4', fromX: 100, fromY: 150, toX: 300, toY: 200 },
    ];
    const routed = routeDependencyArrows(arrows);
    expect(at(routed, 0).midXOffset).toBe(0);
    expect(at(routed, 1).midXOffset).toBe(0);
  });

  it('places shorter vertical drops closer to bars than longer overlapping drops', () => {
    // Two arrows leaving fromX = 100: S_long spans 200px, S_short spans 40px (overlapping inside S_long)
    const routed = route([
      { sourceId: 'S_long', targetId: 'T_long', fromX: 100, fromY: 50, toX: 400, toY: 250 },
      { sourceId: 'S_short', targetId: 'T_short', fromX: 100, fromY: 90, toX: 400, toY: 130 },
    ]);
    const longV = at(verticals(at(routed, 0).path), 0);
    const shortV = at(verticals(at(routed, 1).path), 0);
    // Shorter drop sits closer to the source bar (110); longer drop steps outward (116)
    expect(shortV.x).toBe(100 + EXIT_STUB);
    expect(longV.x).toBeGreaterThanOrEqual(shortV.x + ARROW_STAGGER_STEP);
  });

  it('staggers A->T1 and B->T3 even though A and B also share the target T2', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'T1', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      { sourceId: 'A', targetId: 'T2', fromX: 100, fromY: 50, toX: 400, toY: 218 },
      { sourceId: 'B', targetId: 'T2', fromX: 100, fromY: 106, toX: 400, toY: 218 },
      { sourceId: 'B', targetId: 'T3', fromX: 100, fromY: 106, toX: 300, toY: 274 },
    ]);
    const aT1 = at(verticals(at(routed, 0).path), -1);
    const aT2 = at(verticals(at(routed, 1).path), -1);
    const bT2 = at(verticals(at(routed, 2).path), -1);
    const bT3 = at(verticals(at(routed, 3).path), -1);

    expect(aT2.x).toBe(bT2.x);
    expect(Math.abs(aT1.x - bT3.x)).toBeGreaterThanOrEqual(ARROW_STAGGER_STEP);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('checks candidates against the final x of every placed column, not their unshifted x', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 300, toY: 218 },
      { sourceId: 'B', targetId: 'TB', fromX: 100, fromY: 78, toX: 300, toY: 246 },
      { sourceId: 'C', targetId: 'TC', fromX: 106, fromY: 106, toX: 300, toY: 274 },
    ]);
    const xs = routed.map((r) => at(verticals(r.path), 0).x);
    expect(new Set(xs).size).toBe(3);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('keeps one shared trunk for a source with wide and narrow forward gaps >= 22px', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'wide', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      { sourceId: 'A', targetId: 'near', fromX: 100, fromY: 50, toX: 122, toY: 218 },
    ]);
    const wide = at(verticals(at(routed, 0).path), 0);
    const near = at(verticals(at(routed, 1).path), 0);
    expect(wide.x).toBe(near.x);
    expect(wide.x).toBe(110);
    expect(300 - wide.x).toBeGreaterThanOrEqual(ENTRY_STUB);
    expect(122 - near.x).toBeGreaterThanOrEqual(ENTRY_STUB);
  });

  it('draws the exact assigned column instead of recomputing it', () => {
    const routedList = routeDependencyArrows(
      [{ sourceId: 'A', targetId: 'B', fromX: 100, fromY: 50, toX: 300, toY: 162 }],
      {
        cornerRadius: 0,
      },
    );
    const routed = at(routedList, 0);
    expect(routed.path).toBe('M 100 50 H 110 V 162 H 300');
    expect(buildArrowPath({ fromX: 100, fromY: 50, toX: 300, toY: 162 }, { cornerRadius: 0, turnX: 130 })).toBe(
      'M 100 50 H 130 V 162 H 300',
    );
  });

  it('staggers the long entry runs (toX - ENTRY_STUB) of backwards arrows into different targets', () => {
    const routed = route([
      { sourceId: 'S1', targetId: 'T1', fromX: 400, fromY: 50, toX: 100, toY: 162 },
      { sourceId: 'S2', targetId: 'T2', fromX: 420, fromY: 106, toX: 100, toY: 218 },
    ]);
    const entries = routed.map((r) => {
      const found = verticals(r.path).find((v) => v.x < 100);
      if (!found) throw new Error('Expected entry vertical');
      return found;
    });
    expect(entries.some((e) => e.x === 100 - ENTRY_STUB)).toBe(true);
    expect(at(entries, 0).x).not.toBe(at(entries, 1).x);
    expect(Math.max(...entries.map((e) => e.x))).toBeLessThanOrEqual(100 - ENTRY_STUB);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('lets backwards arrows into one target share the entry column and exits from one source share the exit', () => {
    const routed = route([
      { sourceId: 'S1', targetId: 'T', fromX: 400, fromY: 50, toX: 100, toY: 218 },
      { sourceId: 'S2', targetId: 'T', fromX: 420, fromY: 106, toX: 100, toY: 218 },
    ]);
    const entries = routed.map((r) => {
      const found = verticals(r.path).find((v) => v.x < 100);
      if (!found) throw new Error('Expected entry vertical');
      return found;
    });
    expect(at(entries, 0).x).toBe(at(entries, 1).x);

    const sameSource = route([
      { sourceId: 'S', targetId: 'T1', fromX: 400, fromY: 50, toX: 100, toY: 162 },
      { sourceId: 'S', targetId: 'T2', fromX: 400, fromY: 50, toX: 80, toY: 218 },
    ]);
    const exits = sameSource.map((r) => at(verticals(r.path), 0));
    expect(at(exits, 0).x).toBe(410);
    expect(at(exits, 1).x).toBe(410);
    expect(horizontals(at(sameSource, 0).path).some((h) => h.y === 50 + ARROW_LANE_OFFSET)).toBe(true);
    expect(horizontals(at(sameSource, 1).path).some((h) => h.y === 50 + ARROW_LANE_OFFSET)).toBe(true);
  });

  it('staggers forward columns against backwards exit and entry columns in the same system', () => {
    const routed = route([
      { sourceId: 'F', targetId: 'TF', fromX: 100, fromY: 50, toX: 300, toY: 162 },
      { sourceId: 'B', targetId: 'TB', fromX: 100, fromY: 106, toX: 60, toY: 218 },
      { sourceId: 'C', targetId: 'TC', fromX: 500, fromY: 50, toX: 300, toY: 218 },
    ]);
    const forwardX = at(verticals(at(routed, 0).path), 0).x;
    const exitX = at(verticals(at(routed, 1).path), 0).x;
    expect(forwardX).not.toBe(exitX);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('packs overlapping gutter lanes around the row divider (±ROW_HEIGHT/2) without touching bars', () => {
    const below = route([
      { sourceId: 'S1', targetId: 'T1', fromX: 400, fromY: 50, toX: 100, toY: 170 },
      { sourceId: 'S2', targetId: 'T2', fromX: 250, fromY: 50, toX: 50, toY: 210 },
    ]);
    const belowLanes = below.map((r) =>
      Math.max(
        ...horizontals(r.path)
          .map((h) => h.y)
          .filter((y) => y > 50 && y < 90),
      ),
    );
    expect(new Set(belowLanes).size).toBe(2);
    for (const y of belowLanes) {
      expect(y).toBeGreaterThanOrEqual(50 + BAR_HEIGHT / 2 + 2);
      expect(y).toBeLessThanOrEqual(50 + ROW_HEIGHT - BAR_HEIGHT / 2 - 2);
    }

    const above = route([
      { sourceId: 'S1', targetId: 'T1', fromX: 400, fromY: 210, toX: 100, toY: 90 },
      { sourceId: 'S2', targetId: 'T2', fromX: 250, fromY: 210, toX: 50, toY: 50 },
    ]);
    const aboveLanes = above.map((r) =>
      Math.min(
        ...horizontals(r.path)
          .map((h) => h.y)
          .filter((y) => y < 210 && y > 170),
      ),
    );
    expect(new Set(aboveLanes).size).toBe(2);
    for (const y of aboveLanes) {
      expect(y).toBeGreaterThanOrEqual(210 - ROW_HEIGHT + BAR_HEIGHT / 2 + 2);
      expect(y).toBeLessThanOrEqual(210 - BAR_HEIGHT / 2 - 2);
    }
  });

  it('reuses gutter tracks for non-overlapping X intervals in the same row-divider gutter', () => {
    // Two arrows on the same row divider whose horizontal gutter spans do NOT overlap in X
    const routed = route([
      { sourceId: 'S1', targetId: 'T1', fromX: 200, fromY: 50, toX: 100, toY: 170 }, // x: 88..210
      { sourceId: 'S2', targetId: 'T2', fromX: 500, fromY: 50, toX: 400, toY: 210 }, // x: 388..510
    ]);
    expect(at(routed, 0).laneYOffset).toBe(0);
    expect(at(routed, 1).laneYOffset).toBe(0);
  });

  it('keeps clamped columns from landing on an occupied column', () => {
    // 28px gap: [110, 116]. A gets 110; B shifts to 116 without overlapping A or crowding target
    const routed = route([
      { sourceId: 'A', targetId: 'TA', fromX: 100, fromY: 50, toX: 128, toY: 162 },
      { sourceId: 'B', targetId: 'TB', fromX: 100, fromY: 78, toX: 128, toY: 218 },
    ]);
    const xs = routed.map((r) => at(verticals(r.path), 0).x);
    expect(new Set(xs).size).toBe(2);
    for (const r of routed) {
      const pts = points(r.path);
      expect(128 - at(pts, -2).x).toBeGreaterThanOrEqual(ENTRY_STUB);
    }
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('converges forward arrows that share a target onto a single vertical trunk', () => {
    const arrows = [
      { sourceId: 'task-1', targetId: 'task-3', fromX: 100, fromY: 50, toX: 400, toY: 150 },
      { sourceId: 'task-2', targetId: 'task-3', fromX: 200, fromY: 100, toX: 400, toY: 150 },
    ];
    const routed = route(arrows);
    const v1 = at(verticals(at(routed, 0).path), 0);
    const v2 = at(verticals(at(routed, 1).path), 0);
    expect(v1.x).toBe(388);
    expect(v2.x).toBe(388);
    expect(at(routed, 0).path.endsWith('H 400')).toBe(true);
    expect(at(routed, 1).path.endsWith('H 400')).toBe(true);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('gives precedence to shared target trunk when arrows share both source and target (A->C, B->C, A->D)', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'C', fromX: 100, fromY: 50, toX: 400, toY: 200 },
      { sourceId: 'B', targetId: 'C', fromX: 200, fromY: 100, toX: 400, toY: 200 },
      { sourceId: 'A', targetId: 'D', fromX: 100, fromY: 50, toX: 300, toY: 260 },
    ]);
    const aC = at(verticals(at(routed, 0).path), -1);
    const bC = at(verticals(at(routed, 1).path), -1);
    const aD = at(verticals(at(routed, 2).path), -1);

    expect(aC.x).toBe(388);
    expect(bC.x).toBe(388);
    expect(aD.x).toBe(110);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('falls back cleanly to per-source behaviour when a target group is infeasible', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'C', fromX: 100, fromY: 50, toX: 300, toY: 150 },
      { sourceId: 'B', targetId: 'C', fromX: 285, fromY: 100, toX: 300, toY: 150 }, // dx = 15 < 22 -> compact gutter step
      { sourceId: 'A', targetId: 'D', fromX: 100, fromY: 50, toX: 300, toY: 260 },
    ]);
    const vAC = at(verticals(at(routed, 0).path), 0);
    const vAD = at(verticals(at(routed, 2).path), 0);
    expect(vAC.x).toBe(110);
    expect(vAD.x).toBe(110);

    // B->C uses compact gutter step: exits +10 (295), steps in divider (120), enters +12 (288 -> 300)
    const bPts = points(at(routed, 1).path);
    expect(bPts).toHaveLength(6);
    expect(at(bPts, 1).x).toBe(295);
    expect(at(bPts, 4).x).toBe(288);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('staggers a shared target trunk to the left as one unit when blocked by a shorter column', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'C', fromX: 100, fromY: 40, toX: 400, toY: 240 },
      { sourceId: 'B', targetId: 'C', fromX: 376, fromY: 100, toX: 400, toY: 240 },
      // Shorter drop (60..140) claims 388 first, pushing shared target trunk C left together to 382
      { sourceId: 'U1', targetId: 'U2', fromX: 378, fromY: 60, toX: 500, toY: 140 },
    ]);

    const aC = at(verticals(at(routed, 0).path), 0);
    const bC = at(verticals(at(routed, 1).path), 0);
    expect(aC.x).toBe(382);
    expect(bC.x).toBe(382);
    expect(bC.x).toBeGreaterThanOrEqual(376 + 4);
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('keeps routing strictly geometry-driven regardless of violated flag', () => {
    // Even for a non-violated (e.g. completed blocker) dependency with dx < 0, geometry still uses gutter return
    const nonViolatedBack = route([
      { sourceId: 'DoneBlocker', targetId: 'ActiveBlocked', fromX: 300, fromY: 50, toX: 100, toY: 90, violated: false },
    ]);
    const violatedBack = route([
      {
        sourceId: 'ActiveBlocker',
        targetId: 'ActiveBlocked',
        fromX: 300,
        fromY: 50,
        toX: 100,
        toY: 90,
        violated: true,
      },
    ]);
    expect(at(nonViolatedBack, 0).path).toBe(at(violatedBack, 0).path);
  });

  it('clamps all exit, entry, and turn columns to minX (timelineLeft + 2)', () => {
    const timelineLeft = 520;
    const minX = timelineLeft + 2;

    const routed = route(
      [
        // Target bar starts right at timelineLeft (toX = 520) -> unconstrained entryX would be 508 (in table columns!)
        { sourceId: 'S1', targetId: 'T1', fromX: 620, fromY: 50, toX: 520, toY: 90 },
        // Target bar starts 6px into timeline -> unconstrained entryX would be 514 (in table columns!)
        { sourceId: 'S2', targetId: 'T2', fromX: 640, fromY: 130, toX: 526, toY: 170 },
        // Compact gap near timelineLeft
        { sourceId: 'S3', targetId: 'T3', fromX: 522, fromY: 210, toX: 530, toY: 250 },
      ],
      { minX },
    );

    for (const r of routed) {
      for (const v of verticals(r.path)) {
        expect(v.x).toBeGreaterThanOrEqual(minX);
      }
    }
  });

  it('avoids bar, narrow-label, and milestone obstacles by picking lowest-collision vertical columns', () => {
    const obstacles: ObstacleRect[] = [
      // Intermediate bar on row 2 blocking x = 110 (fromX + EXIT_STUB)
      { left: 80, right: 160, top: 78, bottom: 102, ownerId: 'MID', kind: 'bar' },
      // Narrow-bar floating label right after source S on row 1
      { left: 106, right: 152, top: 41, bottom: 59, ownerId: 'S', kind: 'label' },
      // Inline milestone pill at x = 110 on row 3
      { left: 95, right: 190, top: 121, bottom: 139, ownerId: 'P1', kind: 'milestone' },
    ];

    const avoidedList = route([{ sourceId: 'S', targetId: 'T', fromX: 100, fromY: 50, toX: 400, toY: 170 }], {
      obstacles,
    });
    const avoided = at(avoidedList, 0);
    const turnX = at(verticals(avoided.path), 0).x;
    // Picked a 0-collision column (such as the empty left corridor of T at 388, or past obstacles)
    expect(turnX).toBeGreaterThan(190);
    expect(avoided.hasObstacleCrossing).toBeUndefined();

    // When every valid column crosses an obstacle, picks minimum collisions and flags hasObstacleCrossing
    const wallObstacles: ObstacleRect[] = [
      { left: 90, right: 410, top: 78, bottom: 102, ownerId: 'WALL', kind: 'bar' },
    ];
    const unavoidableList = route([{ sourceId: 'S', targetId: 'T', fromX: 100, fromY: 50, toX: 400, toY: 130 }], {
      obstacles: wallObstacles,
    });
    expect(at(unavoidableList, 0).hasObstacleCrossing).toBe(true);
  });

  it('separates reciprocal rolled-up A<->B edges on adjacent rows cleanly without overlapping', () => {
    const routed = route([
      { sourceId: 'A', targetId: 'B', fromX: 300, fromY: 50, toX: 100, toY: 90 },
      { sourceId: 'B', targetId: 'A', fromX: 300, fromY: 90, toX: 100, toY: 50 },
    ]);
    expect(routed).toHaveLength(2);

    const hA = horizontals(at(routed, 0).path).find((h) => h.y > 50 && h.y < 90);
    const hB = horizontals(at(routed, 1).path).find((h) => h.y > 50 && h.y < 90);
    expect(hA).toBeDefined();
    expect(hB).toBeDefined();
    if (!hA || !hB) return;
    // Distinct horizontal lanes in the shared row-divider gutter
    expect(Math.abs(hA.y - hB.y)).toBeGreaterThanOrEqual(ARROW_LANE_STAGGER_STEP);
    // Distinct vertical entry & exit columns
    expectNoUnrelatedVerticalOverlap(routed);
  });

  it('prevents unrelated vertical overlaps across 40 dense arrows triggering Treap rotations', () => {
    // Deterministic LCG across seeds 1..20 with <= 4 arrows per fromX (within maxSteps=5) and
    // dense overlapping Y spans to exercise Treap left/right rotations across shared X buckets.
    for (let initialSeed = 1; initialSeed <= 20; initialSeed++) {
      let seed = initialSeed;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 0x100000000;
      };
      const edges: DependencyArrowEdge[] = Array.from({ length: 40 }, (_, i) => {
        const y1 = 50 + Math.floor(nextRand() * 25) * ROW_HEIGHT;
        let y2 = 50 + Math.floor(nextRand() * 25) * ROW_HEIGHT;
        if (y2 === y1) y2 += ROW_HEIGHT;
        const fromX = 200 + (i % 12) * 36;
        const toX = fromX + 120 + Math.floor(nextRand() * 4) * 30;
        return {
          sourceId: `S-${String(i)}`,
          targetId: `T-${String(i)}`,
          fromX,
          fromY: y1,
          toX,
          toY: y2,
        };
      });
      const routed = routeDependencyArrows(edges);
      expect(routed).toHaveLength(40);
      expectNoUnrelatedVerticalOverlap(routed);
    }
  });

  it('scales near-linearly (O(n log n) benchmark guard against superlinear regression)', () => {
    const buildWorkload = (count: number): DependencyArrowEdge[] =>
      Array.from({ length: count }, (_, i) => {
        const y1 = 50 + i * ROW_HEIGHT;
        const y2 = 50 + ((i + 5) % count) * ROW_HEIGHT;
        const isBack = i % 3 === 0;
        const base = 100 + (i % 100) * 14;
        return {
          sourceId: `S-${String(i)}`,
          targetId: `T-${String(i)}`,
          fromX: isBack ? base + 250 : base,
          fromY: y1,
          toX: isBack ? base : base + 280,
          toY: y2 === y1 ? y1 + ROW_HEIGHT : y2,
        };
      });

    const small = buildWorkload(200);
    const large = buildWorkload(2000);

    // Warm up JIT
    routeDependencyArrows(small);

    const t0 = performance.now();
    routeDependencyArrows(small);
    const elapsedSmall = performance.now() - t0;

    const t1 = performance.now();
    const resLarge = routeDependencyArrows(large);
    const elapsedLarge = performance.now() - t1;

    expect(resLarge).toHaveLength(2000);
    // 10x input: O(n^2) would be ~100x slower; O(n log n) stays well below 30x (with floor for sub-ms small runs)
    const ratio = elapsedLarge / Math.max(elapsedSmall, 2);
    expect(ratio).toBeLessThan(30);
    expect(elapsedLarge).toBeLessThan(1000);
  });
});

describe('bar rect index & shared-project disambiguation', () => {
  it('guards zero-size and non-finite rects', () => {
    expect(isValidBarRect({ left: 10, right: 10, top: 0, bottom: 24 })).toBe(false);
    expect(isValidBarRect({ left: 10, right: 50, top: 20, bottom: 20 })).toBe(false);
    expect(isValidBarRect({ left: 10, right: Number.NaN, top: 0, bottom: 24 })).toBe(false);
    expect(isValidBarRect({ left: 10, right: 50, top: 0, bottom: 24 })).toBe(true);

    const idx = buildBarRectIndex([
      { rowKey: 'ZERO', id: 'ZERO', left: 0, right: 0, top: 0, bottom: 0, centerY: 0 },
      { rowKey: 'VALID', id: 'VALID', left: 100, right: 200, top: 40, bottom: 64, centerY: 52 },
    ]);
    expect(idx.byId.has('ZERO')).toBe(false);
    expect(idx.byId.has('VALID')).toBe(true);
  });

  it('disambiguates duplicate data-task-bar IDs across shared projects under two initiatives by rowKey subtree', () => {
    const bars: BarRect[] = [
      {
        rowKey: 'init:A/proj:shared/ENG-1',
        id: 'ENG-1',
        left: 100,
        right: 200,
        top: 88,
        bottom: 112,
        centerY: 100,
      },
      {
        rowKey: 'init:A/proj:shared/ENG-2',
        id: 'ENG-2',
        left: 250,
        right: 350,
        top: 128,
        bottom: 152,
        centerY: 140,
      },
      {
        rowKey: 'init:B/proj:shared/ENG-1',
        id: 'ENG-1',
        left: 100,
        right: 200,
        top: 288,
        bottom: 312,
        centerY: 300,
      },
      {
        rowKey: 'init:B/proj:shared/ENG-2',
        id: 'ENG-2',
        left: 250,
        right: 350,
        top: 328,
        bottom: 352,
        centerY: 340,
      },
      {
        rowKey: 'init:B/proj:only-b/B-1',
        id: 'B-1',
        left: 400,
        right: 500,
        top: 368,
        bottom: 392,
        centerY: 380,
      },
    ];
    const index = buildBarRectIndex(bars);

    // ENG-1 -> B-1 picks init:B's ENG-1 (shared init:B ancestor), never init:A's ENG-1
    const crossInit = resolveBarPair('ENG-1', 'B-1', index);
    expect(crossInit?.source.rowKey).toBe('init:B/proj:shared/ENG-1');
    expect(crossInit?.target.rowKey).toBe('init:B/proj:only-b/B-1');

    // ENG-1 -> ENG-2 picks same-subtree pair (init:A -> init:A), never crossing initiatives
    const sameProject = resolveBarPair('ENG-1', 'ENG-2', index);
    expect(sameProject?.source.rowKey).toBe('init:A/proj:shared/ENG-1');
    expect(sameProject?.target.rowKey).toBe('init:A/proj:shared/ENG-2');

    // Exact rowKey rollup anchor resolves directly
    const exactRollup = resolveBarPair('init:B/proj:shared/ENG-1', 'B-1', index);
    expect(exactRollup?.source.rowKey).toBe('init:B/proj:shared/ENG-1');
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
    expect(at(edges, 0).members).toEqual([{ sourceId: 'A', targetId: 'B' }]);
  });

  it('takes the union of task.blocks and task.blockedBy (matching computeDepViolations) and deduplicates', () => {
    const edges = resolveDependencyEdges([
      task('A', ['B']),
      task('B', [], { blockedBy: ['A', 'C'] }), // A->B appears in both; C->B appears only in B.blockedBy
      task('C', []),
    ]);
    expect(pairs(edges)).toEqual(['A->B', 'C->B']);
    expect(at(edges, 0).members).toEqual([{ sourceId: 'A', targetId: 'B' }]);
    expect(at(edges, 1).members).toEqual([{ sourceId: 'C', targetId: 'B' }]);
  });

  it('preserves separate directed edges for reciprocal rolled-up A<->B dependencies', () => {
    const tasks = [
      task('P'),
      task('P1', ['Q1']),
      task('P2', [], { blockedBy: ['Q2'] }),
      task('Q'),
      task('Q1'),
      task('Q2'),
    ];
    const hidden = new Map([
      ['P1', 'P'],
      ['P2', 'P'],
      ['Q1', 'Q'],
      ['Q2', 'Q'],
    ]);
    const edges = resolveDependencyEdges(tasks, hidden);
    expect(pairs(edges)).toEqual(['P->Q', 'Q->P']);
    expect(at(edges, 0).members).toEqual([{ sourceId: 'P1', targetId: 'Q1' }]);
    expect(at(edges, 1).members).toEqual([{ sourceId: 'Q2', targetId: 'P2' }]);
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
    expect(at(edges, 0).members).toEqual([
      { sourceId: 'P1', targetId: 'X' },
      { sourceId: 'P2', targetId: 'X' },
    ]);
  });

  it('merges a rolled-up relation with an existing direct one', () => {
    const tasks = [task('P', ['X']), task('P1', ['X']), task('X')];
    const edges = resolveDependencyEdges(tasks, new Map([['P1', 'P']]));
    expect(pairs(edges)).toEqual(['P->X']);
    expect(at(edges, 0).members).toHaveLength(2);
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

  it('exports buildArrowGeometry trimming stem cleanly for arrowheads', () => {
    const geom = buildArrowGeometry('M 100 50 H 200', 200, 50);
    expect(geom.stemPath).toBe('M 100 50 H 193');
    expect(geom.headPath).toContain('L 197 50');
  });
});
