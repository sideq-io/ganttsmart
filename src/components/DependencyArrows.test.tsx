// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARROWHEAD_TIP_GAP, type BarRect, type DependencyEdge, type ObstacleRect } from '@/utils/dependencyArrows';
import DependencyArrows, { NORMAL_ARROW_COLOR_DARK, NORMAL_ARROW_COLOR_LIGHT } from './DependencyArrows';

describe('DependencyArrows component', () => {
  let container: HTMLDivElement | null = null;
  let chartContainer: HTMLDivElement | null = null;
  let root: Root | null = null;
  let resizeObservers: MockResizeObserver[] = [];

  class MockResizeObserver {
    callback: ResizeObserverCallback;
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    constructor(cb: ResizeObserverCallback) {
      this.callback = cb;
      resizeObservers.push(this);
    }
    trigger() {
      this.callback([], this);
    }
  }

  beforeEach(() => {
    resizeObservers = [];
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    container = document.createElement('div');
    document.body.appendChild(container);

    chartContainer = document.createElement('div');
    container.appendChild(chartContainer);

    chartContainer.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: 1000,
      bottom: 800,
      width: 1000,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    chartContainer = null;
    vi.unstubAllGlobals();
  });

  function setupTaskBar(
    id: string,
    rect: { left: number; right: number; top: number; bottom: number },
    rowKey?: string,
  ) {
    const bar = document.createElement('div');
    bar.setAttribute('data-task-bar', id);
    if (rowKey) bar.setAttribute('data-bar-row-key', rowKey);
    bar.getBoundingClientRect = () => ({
      ...rect,
      width: rect.right - rect.left,
      height: rect.bottom - rect.top,
      x: rect.left,
      y: rect.top,
      toJSON: () => {},
    });
    chartContainer?.appendChild(bar);
    return bar;
  }

  it('renders non-selected arrows inside one <g opacity="0.72"> with opaque strokes and no junction dots', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('B', { left: 100, right: 200, top: 90, bottom: 110 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    const bgGroup = container?.querySelector('g[data-arrow-group="background"]');
    expect(bgGroup).not.toBeNull();
    if (!bgGroup) return;
    expect(bgGroup.getAttribute('opacity')).toBe('0.72');

    // Individual visual paths carry no per-path opacity so shared trunks don't double-darken
    const visualPaths = bgGroup.querySelectorAll('path[data-arrow-source]');
    expect(visualPaths).toHaveLength(2);
    for (const p of visualPaths) {
      expect(p.getAttribute('opacity')).toBeNull();
    }

    // Smartsheet cleanup: no PCB solder junction dots
    expect(container?.querySelectorAll('circle[data-arrow-junction]')).toHaveLength(0);
  });

  it('draws explicit <path> triangle arrowheads 3px short of toX with no <marker> elements', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    const svg = container?.querySelector('svg');
    expect(svg).not.toBeNull();
    if (!svg) return;
    expect(svg.querySelectorAll('marker')).toHaveLength(0);

    const stem = svg.querySelector('path[data-arrow-source="A"][data-arrow-target="T"]');
    expect(stem).not.toBeNull();
    if (!stem) return;
    expect(stem.getAttribute('marker-end')).toBeNull();
    const stemCoords = (stem.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
    const stemEndX = stemCoords[stemCoords.length - 1];
    expect(stemEndX).toBeLessThanOrEqual(400 - ARROWHEAD_TIP_GAP);

    const head = svg.querySelector('path[data-arrow-head="A->T"]');
    expect(head).not.toBeNull();
    if (!head) return;
    expect(head.getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_DARK);
    const headCoords = (head.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
    // Triangle tip is at index 2 (x) and 3 (y), 3px short of bar left (400)
    expect(headCoords[2]).toBe(400 - ARROWHEAD_TIP_GAP);
    expect(headCoords[3]).toBe(200);
  });

  it('tags transparent hit paths with data-export-hide and 8px desktop hit stroke', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    const hitTarget = container?.querySelector('path[data-arrow-hit-target="A->T"]');
    expect(hitTarget).not.toBeNull();
    if (!hitTarget) return;
    expect(hitTarget.hasAttribute('data-export-hide')).toBe(true);
    expect(hitTarget.getAttribute('stroke')).toBe('transparent');
    expect(hitTarget.getAttribute('stroke-width')).toBe('8');
    expect(hitTarget.getAttribute('class')).toContain('dep-arrow-hit');
  });

  it('dims unrelated arrows to 0.15 group opacity when an arrow is selected', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('B', { left: 100, right: 200, top: 90, bottom: 110 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          contentWidth={1000}
          selectedArrow={{ sourceId: 'B', targetId: 'T' }}
        />,
      );
    });

    const bgGroup = container?.querySelector('g[data-arrow-group="background"]');
    expect(bgGroup).not.toBeNull();
    if (!bgGroup) return;
    expect(bgGroup.getAttribute('opacity')).toBe('0.15');
    expect(bgGroup.querySelector('path[data-arrow-source="A"][data-arrow-target="T"]')).not.toBeNull();
    expect(
      container?.querySelector('path[data-arrow-source="B"][data-arrow-target="T"]')?.getAttribute('data-selected'),
    ).toBe('true');
  });

  it('applies severity colors and dasharrays (violated > crossProject > normal)', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('B', { left: 100, right: 200, top: 90, bottom: 110 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const crossEdges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: true },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={crossEdges} containerRef={{ current: chartContainer }} contentWidth={1000} />,
      );
    });

    const aPath = container?.querySelector('path[data-arrow-source="A"]');
    expect(aPath).not.toBeNull();
    if (!aPath) return;
    expect(aPath.getAttribute('stroke')).toBe('#8b5cf6');
    expect(aPath.getAttribute('stroke-dasharray')).toBe('4 3');

    const depViolations = new Map<string, string[]>([['T', ['A']]]);
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={crossEdges}
          containerRef={{ current: chartContainer }}
          depViolations={depViolations}
          contentWidth={1000}
        />,
      );
    });

    expect(aPath.getAttribute('stroke')).toBe('#f97316');
    expect(aPath.getAttribute('stroke-dasharray')).toBe('8 4');
    expect(container?.querySelector('path[data-arrow-head="A->T"]')?.getAttribute('fill')).toBe('#f97316');
  });

  it('uses theme-adaptive neutral colors for normal arrows and updates on html.light toggle', async () => {
    document.documentElement.classList.remove('light');
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    const normalHead = container?.querySelector('path[data-arrow-head="A->T"]');
    const normalPath = container?.querySelector('path[data-arrow-source="A"]');
    expect(normalHead).not.toBeNull();
    expect(normalPath).not.toBeNull();
    expect(normalHead?.getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_DARK);
    expect(normalPath?.getAttribute('stroke')).toBe(NORMAL_ARROW_COLOR_DARK);

    await act(async () => {
      document.documentElement.classList.add('light');
      await Promise.resolve();
    });

    expect(normalHead?.getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_LIGHT);
    expect(normalPath?.getAttribute('stroke')).toBe(NORMAL_ARROW_COLOR_LIGHT);

    document.documentElement.classList.remove('light');
  });

  it('highlights connected predecessor/successor arrows on bar hover and dims unrelated arrows', async () => {
    const barA = setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    const barB = setupTaskBar('B', { left: 200, right: 300, top: 90, bottom: 110 });
    setupTaskBar('C', { left: 400, right: 500, top: 140, bottom: 160 });
    setupTaskBar('X', { left: 600, right: 700, top: 40, bottom: 60 });
    setupTaskBar('Y', { left: 800, right: 900, top: 140, bottom: 160 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'B', members: [{ sourceId: 'A', targetId: 'B' }], crossProject: false },
      { sourceId: 'B', targetId: 'C', members: [{ sourceId: 'B', targetId: 'C' }], crossProject: false },
      { sourceId: 'X', targetId: 'Y', members: [{ sourceId: 'X', targetId: 'Y' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    expect(container?.querySelector('g[data-arrow-group="background"]')?.getAttribute('opacity')).toBe('0.72');
    expect(container?.querySelectorAll('path[data-highlighted="true"]')).toHaveLength(0);

    await act(async () => {
      await Promise.resolve();
      barB.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });

    const bgGroup = container?.querySelector('g[data-arrow-group="background"]');
    expect(bgGroup).not.toBeNull();
    if (!bgGroup) return;
    expect(bgGroup.getAttribute('opacity')).toBe('0.15');
    expect(bgGroup.querySelector('path[data-arrow-source="X"][data-arrow-target="Y"]')).not.toBeNull();
    expect(
      container?.querySelector('path[data-arrow-source="A"][data-arrow-target="B"]')?.getAttribute('data-highlighted'),
    ).toBe('true');
    expect(
      container?.querySelector('path[data-arrow-source="B"][data-arrow-target="C"]')?.getAttribute('data-highlighted'),
    ).toBe('true');

    await act(async () => {
      await Promise.resolve();
      barB.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: barA }));
      barA.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: barB }));
    });
    expect(
      container?.querySelector('path[data-arrow-source="A"][data-arrow-target="B"]')?.getAttribute('data-highlighted'),
    ).toBe('true');
    expect(bgGroup.querySelector('path[data-arrow-source="B"][data-arrow-target="C"]')).not.toBeNull();

    await act(async () => {
      await Promise.resolve();
      barA.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: chartContainer }));
    });
    expect(container?.querySelector('g[data-arrow-group="background"]')?.getAttribute('opacity')).toBe('0.72');
    expect(container?.querySelectorAll('path[data-highlighted="true"]')).toHaveLength(0);
  });

  it('renders <title> tooltips including rolled-up count and conflict count', async () => {
    setupTaskBar('P', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('Q', { left: 300, right: 400, top: 100, bottom: 120 });

    const edges: DependencyEdge[] = [
      {
        sourceId: 'P',
        targetId: 'Q',
        members: [
          { sourceId: 'P-1', targetId: 'Q-1' },
          { sourceId: 'P-2', targetId: 'Q-1' },
          { sourceId: 'P-3', targetId: 'Q-2' },
        ],
        crossProject: false,
      },
    ];
    const depViolations = new Map<string, string[]>([['Q-1', ['P-2']]]);

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          depViolations={depViolations}
          contentWidth={1000}
        />,
      );
    });

    const title = container?.querySelector('svg g title');
    expect(title?.textContent).toContain('3 dependencies (1 conflict)');
  });

  it('adds role="button" and tabIndex={0}, selects on Enter/Space, and removes selected arrow on Delete/Backspace', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('T', { left: 300, right: 400, top: 100, bottom: 120 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];
    const onSelectArrow = vi.fn();
    const onRemoveArrow = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          contentWidth={1000}
          selectedArrow={null}
          onSelectArrow={onSelectArrow}
          onRemoveArrow={onRemoveArrow}
        />,
      );
    });

    const hitTarget = container?.querySelector('path[data-arrow-hit-target="A->T"]');
    expect(hitTarget).not.toBeNull();
    if (!hitTarget) return;
    expect(hitTarget.getAttribute('role')).toBe('button');
    expect(hitTarget.getAttribute('tabindex')).toBe('0');

    await act(async () => {
      await Promise.resolve();
      hitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      hitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      hitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    expect(onSelectArrow).toHaveBeenCalledTimes(2);
    expect(onRemoveArrow).not.toHaveBeenCalled();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          contentWidth={1000}
          selectedArrow={{ sourceId: 'A', targetId: 'T' }}
          onSelectArrow={onSelectArrow}
          onRemoveArrow={onRemoveArrow}
        />,
      );
    });

    const selectedHitTarget = container?.querySelector('path[data-arrow-hit-target="A->T"]');
    expect(selectedHitTarget).not.toBeNull();
    if (!selectedHitTarget) return;
    expect(selectedHitTarget.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      await Promise.resolve();
      selectedHitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      selectedHitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    });
    expect(onRemoveArrow).toHaveBeenCalledTimes(2);
    expect(onRemoveArrow).toHaveBeenCalledWith('A', 'T');
  });

  it('uses model-driven bars with SVG clipPath, minX clamping, and live activeBarDrag without DOM scans', async () => {
    expect(chartContainer).not.toBeNull();
    if (!chartContainer) return;
    const spyQuery = vi.spyOn(chartContainer, 'querySelectorAll');
    const bars: BarRect[] = [
      { rowKey: 'A', id: 'A', left: 620, right: 700, top: 88, bottom: 112, centerY: 100 },
      // Target starts right at timelineLeft = 520 -> entryX clamped to minX = 522 + SVG clipPath at x = 520
      { rowKey: 'T', id: 'T', left: 520, right: 600, top: 168, bottom: 192, centerY: 180 },
    ];
    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          timelineLeft={520}
          contentWidth={1200}
          contentHeight={400}
        />,
      );
    });

    // Zero DOM bar scans
    expect(spyQuery).not.toHaveBeenCalled();

    const svg = container?.querySelector('svg');
    expect(svg).not.toBeNull();
    const clipRect = svg?.querySelector('clipPath rect');
    expect(clipRect).not.toBeNull();
    expect(clipRect?.getAttribute('x')).toBe('520');
    expect(clipRect?.getAttribute('width')).toBe('680');

    const stem = svg?.querySelector('path[data-arrow-source="A"][data-arrow-target="T"]');
    expect(stem).not.toBeNull();
    if (!stem) return;
    const initialD = stem.getAttribute('d') ?? '';
    // Vertical column vertex is clamped to >= minX (522), and stem stays >= timelineLeft (520)
    const vertexXs: number[] = [];
    const allXs: number[] = [];
    for (const cmd of initialD.trim().split(/\s(?=[MHVLQA])/)) {
      const [op, ...args] = cmd.split(/\s+/);
      if (op === 'M' || op === 'L' || op === 'H') {
        allXs.push(Number(args[0]));
      } else if (op === 'Q') {
        const qNums = args.join(' ').replace(/,/g, ' ').trim().split(/\s+/).map(Number);
        vertexXs.push(qNums[0] ?? 0);
        allXs.push(qNums[0] ?? 0, qNums[2] ?? 0);
      }
    }
    expect(Math.min(...vertexXs)).toBeGreaterThanOrEqual(522);
    expect(Math.min(...allXs)).toBeGreaterThanOrEqual(520);

    // Apply live activeBarDrag for bar A (moved right by +100px relative to timelineLeft)
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          timelineLeft={520}
          contentWidth={1200}
          contentHeight={400}
          activeBarDrag={{ rowKey: 'A', id: 'A', barLeft: 200, barRight: 280 }}
        />,
      );
    });

    const draggedD = stem.getAttribute('d') ?? '';
    expect(draggedD).not.toBe(initialD);
    // Starts at timelineLeft (520) + barRight (280) = 800
    expect(draggedD.startsWith('M 800 100')).toBe(true);
  });

  it('guards zero-size rects and disambiguates duplicate data-task-bar IDs in DOM fallback mode', async () => {
    setupTaskBar('ZERO', { left: 0, right: 0, top: 0, bottom: 0 });
    setupTaskBar('A', { left: 100, right: 200, top: 40, bottom: 60 }, 'init:1/proj:shared/A');
    setupTaskBar('A', { left: 100, right: 200, top: 240, bottom: 260 }, 'init:2/proj:shared/A');
    setupTaskBar('B', { left: 300, right: 400, top: 280, bottom: 300 }, 'init:2/proj:only2/B');

    const edges: DependencyEdge[] = [
      { sourceId: 'ZERO', targetId: 'B', members: [{ sourceId: 'ZERO', targetId: 'B' }], crossProject: false },
      { sourceId: 'A', targetId: 'B', members: [{ sourceId: 'A', targetId: 'B' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    // ZERO rect skipped
    expect(container?.querySelector('path[data-arrow-source="ZERO"]')).toBeNull();
    // A->B connects from init:2's A (y=250), not init:1's A (y=50)
    const abStem = container?.querySelector('path[data-arrow-source="A"][data-arrow-target="B"]');
    expect(abStem).not.toBeNull();
    expect(abStem?.getAttribute('d')?.startsWith('M 200 250')).toBe(true);
  });

  it('renders a 3px bg-primary halo on unavoidable obstacle crossings', async () => {
    const bars: BarRect[] = [
      { rowKey: 'A', id: 'A', left: 100, right: 200, top: 38, bottom: 62, centerY: 50 },
      { rowKey: 'T', id: 'T', left: 300, right: 400, top: 118, bottom: 142, centerY: 130 },
    ];
    const obstacles: ObstacleRect[] = [{ left: 150, right: 350, top: 78, bottom: 102, ownerId: 'WALL', kind: 'bar' }];
    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          obstacles={obstacles}
          contentWidth={1000}
          contentHeight={300}
        />,
      );
    });

    const halo = container?.querySelector('path[data-arrow-halo="true"]');
    expect(halo).not.toBeNull();
    expect(halo?.getAttribute('stroke')).toBe('var(--color-bg-primary)');
    expect(halo?.getAttribute('stroke-width')).toBe('4.5');
  });

  it('coalesces multiple ResizeObserver notifications to 1 recompute per animation frame', async () => {
    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queued.push(cb);
      return queued.length;
    });

    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('T', { left: 300, right: 400, top: 100, bottom: 120 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    expect(queued).toHaveLength(0);
    expect(resizeObservers.length).toBeGreaterThanOrEqual(1);

    // Fire ResizeObserver 5 times in the same frame -> coalesced to 1 rAF callback
    act(() => {
      for (let i = 0; i < 5; i++) {
        resizeObservers[0]?.trigger();
      }
    });
    expect(queued).toHaveLength(1);

    await act(async () => {
      await Promise.resolve();
      queued[0]?.(16);
    });

    // Next frame can schedule again
    act(() => {
      resizeObservers[0]?.trigger();
    });
    expect(queued).toHaveLength(2);
  });
});
