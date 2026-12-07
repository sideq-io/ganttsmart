// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARROWHEAD_TIP_GAP, type DependencyEdge } from '@/utils/dependencyArrows';
import DependencyArrows, { NORMAL_ARROW_COLOR_DARK, NORMAL_ARROW_COLOR_LIGHT } from './DependencyArrows';

describe('DependencyArrows component', () => {
  let container: HTMLDivElement | null = null;
  let chartContainer: HTMLDivElement | null = null;
  let root: Root | null = null;

  class MockResizeObserver {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', MockResizeObserver);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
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
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    chartContainer = null;
    vi.unstubAllGlobals();
  });

  function setupTaskBar(id: string, rect: { left: number; right: number; top: number; bottom: number }) {
    const bar = document.createElement('div');
    bar.setAttribute('data-task-bar', id);
    bar.getBoundingClientRect = () => ({
      ...rect,
      width: rect.right - rect.left,
      height: rect.bottom - rect.top,
      x: rect.left,
      y: rect.top,
      toJSON: () => {},
    });
    chartContainer!.appendChild(bar);
    return bar;
  }

  it('renders non-selected arrows and deduplicated junctions inside one <g opacity="0.72"> with opaque strokes', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('B', { left: 100, right: 200, top: 90, bottom: 110 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      root!.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    const bgGroup = container!.querySelector('g[data-arrow-group="background"]')!;
    expect(bgGroup).not.toBeNull();
    expect(bgGroup.getAttribute('opacity')).toBe('0.72');

    // Individual visual paths carry no per-path opacity so shared trunks don't double-darken
    const visualPaths = bgGroup.querySelectorAll('path[data-arrow-source]');
    expect(visualPaths).toHaveLength(2);
    for (const p of visualPaths) {
      expect(p.getAttribute('opacity')).toBeNull();
    }

    const junctions = bgGroup.querySelectorAll('circle[data-arrow-junction]');
    // Exactly 1 junction where B->T merges into A->T's vertical trunk at (388, 100)
    expect(junctions).toHaveLength(1);

    const circle = junctions[0];
    expect(circle.getAttribute('cx')).toBe('388');
    expect(circle.getAttribute('cy')).toBe('100');
    expect(circle.getAttribute('r')).toBe('2.75');
    expect(circle.getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_DARK);
    expect(circle.getAttribute('opacity')).toBeNull();
    expect(circle.getAttribute('class')).toContain('pointer-events-none');

    // Paint order inside the group: circle elements are appended after arrow <g> elements
    const groupChildren = Array.from(bgGroup.children);
    const lastArrowIdx = groupChildren.findLastIndex((el) => el.tagName.toLowerCase() === 'g');
    const firstCircleIdx = groupChildren.findIndex((el) => el.tagName.toLowerCase() === 'circle');
    expect(firstCircleIdx).toBeGreaterThan(lastArrowIdx);
  });

  it('draws explicit <path> triangle arrowheads 3px short of toX with no <marker> elements', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      root!.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    const svg = container!.querySelector('svg')!;
    expect(svg.querySelectorAll('marker')).toHaveLength(0);

    const stem = svg.querySelector('path[data-arrow-source="A"][data-arrow-target="T"]')!;
    expect(stem.getAttribute('marker-end')).toBeNull();
    const stemCoords = stem
      .getAttribute('d')!
      .match(/-?[\d.]+/g)!
      .map(Number);
    const stemEndX = stemCoords[stemCoords.length - 1];
    expect(stemEndX).toBeLessThanOrEqual(400 - ARROWHEAD_TIP_GAP);

    const head = svg.querySelector('path[data-arrow-head="A->T"]')!;
    expect(head).not.toBeNull();
    expect(head.getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_DARK);
    const headCoords = head
      .getAttribute('d')!
      .match(/-?[\d.]+/g)!
      .map(Number);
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
      root!.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    const hitTarget = container!.querySelector('path[data-arrow-hit-target="A->T"]')!;
    expect(hitTarget.hasAttribute('data-export-hide')).toBe(true);
    expect(hitTarget.getAttribute('stroke')).toBe('transparent');
    expect(hitTarget.getAttribute('stroke-width')).toBe('8');
    expect(hitTarget.getAttribute('class')).toContain('dep-arrow-hit');
  });

  it('highlights participating junction dot in foreground when an arrow is selected', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('B', { left: 100, right: 200, top: 90, bottom: 110 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      root!.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          contentWidth={1000}
          selectedArrow={{ sourceId: 'B', targetId: 'T' }}
        />,
      );
    });

    const bgGroup = container!.querySelector('g[data-arrow-group="background"]')!;
    expect(bgGroup.getAttribute('opacity')).toBe('0.15');
    expect(bgGroup.querySelectorAll('circle[data-arrow-junction]')).toHaveLength(0);

    const junctions = container!.querySelectorAll('svg > circle[data-arrow-junction]');
    expect(junctions).toHaveLength(1);
    expect(junctions[0].getAttribute('r')).toBe('3.5');
    expect(junctions[0].getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_DARK);
  });

  it('dims unrelated arrows and junction dot to 0.15 group opacity when an unrelated arrow is selected', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('B', { left: 100, right: 200, top: 90, bottom: 110 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });
    setupTaskBar('X', { left: 600, right: 700, top: 40, bottom: 60 });
    setupTaskBar('Y', { left: 800, right: 900, top: 100, bottom: 120 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
      { sourceId: 'X', targetId: 'Y', members: [{ sourceId: 'X', targetId: 'Y' }], crossProject: false },
    ];

    await act(async () => {
      root!.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          contentWidth={1000}
          selectedArrow={{ sourceId: 'X', targetId: 'Y' }}
        />,
      );
    });

    const bgGroup = container!.querySelector('g[data-arrow-group="background"]')!;
    expect(bgGroup.getAttribute('opacity')).toBe('0.15');
    const bgJunctions = bgGroup.querySelectorAll('circle[data-arrow-junction]');
    expect(bgJunctions).toHaveLength(1);
    expect(bgJunctions[0].getAttribute('r')).toBe('2.75');
  });

  it('applies highest severity color (violated > crossProject > normal)', async () => {
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('B', { left: 100, right: 200, top: 90, bottom: 110 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const crossEdges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: true },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      root!.render(
        <DependencyArrows edges={crossEdges} containerRef={{ current: chartContainer }} contentWidth={1000} />,
      );
    });

    let junctions = container!.querySelectorAll('circle[data-arrow-junction]');
    expect(junctions).toHaveLength(1);
    expect(junctions[0].getAttribute('fill')).toBe('#8b5cf6');

    const depViolations = new Map<string, string[]>([['T', ['A']]]);

    await act(async () => {
      root!.render(
        <DependencyArrows
          edges={crossEdges}
          containerRef={{ current: chartContainer }}
          depViolations={depViolations}
          contentWidth={1000}
        />,
      );
    });

    junctions = container!.querySelectorAll('circle[data-arrow-junction]');
    expect(junctions).toHaveLength(1);
    expect(junctions[0].getAttribute('fill')).toBe('#f97316');
  });

  it('highlights all participating junctions when an arrow participating in 2+ junctions is selected', async () => {
    setupTaskBar('Top', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('S', { left: 0, right: 100, top: 90, bottom: 110 });
    setupTaskBar('T', { left: 400, right: 500, top: 240, bottom: 260 });
    setupTaskBar('D', { left: 600, right: 700, top: 140, bottom: 160 });

    const edges: DependencyEdge[] = [
      { sourceId: 'Top', targetId: 'T', members: [{ sourceId: 'Top', targetId: 'T' }], crossProject: false },
      { sourceId: 'S', targetId: 'T', members: [{ sourceId: 'S', targetId: 'T' }], crossProject: false },
      { sourceId: 'S', targetId: 'D', members: [{ sourceId: 'S', targetId: 'D' }], crossProject: false },
    ];

    await act(async () => {
      root!.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          contentWidth={1000}
          selectedArrow={{ sourceId: 'S', targetId: 'T' }}
        />,
      );
    });

    const junctions = container!.querySelectorAll('svg > circle[data-arrow-junction]');
    expect(junctions).toHaveLength(2);
    for (const circle of junctions) {
      expect(circle.getAttribute('r')).toBe('3.5');
    }
  });

  it('uses theme-adaptive neutral colors for normal arrows and updates on html.light toggle', async () => {
    document.documentElement.classList.remove('light');
    setupTaskBar('A', { left: 0, right: 100, top: 40, bottom: 60 });
    setupTaskBar('B', { left: 100, right: 200, top: 90, bottom: 110 });
    setupTaskBar('T', { left: 400, right: 500, top: 190, bottom: 210 });

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      root!.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    const normalHead = container!.querySelector('path[data-arrow-head="A->T"]')!;
    const normalPath = container!.querySelector('path[data-arrow-source="A"]')!;
    const normalJunction = container!.querySelector('circle[data-arrow-junction]')!;
    expect(normalHead.getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_DARK);
    expect(normalPath.getAttribute('stroke')).toBe(NORMAL_ARROW_COLOR_DARK);
    expect(normalJunction.getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_DARK);

    await act(async () => {
      document.documentElement.classList.add('light');
      await Promise.resolve();
    });

    expect(normalHead.getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_LIGHT);
    expect(normalPath.getAttribute('stroke')).toBe(NORMAL_ARROW_COLOR_LIGHT);
    expect(normalJunction.getAttribute('fill')).toBe(NORMAL_ARROW_COLOR_LIGHT);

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
      root!.render(<DependencyArrows edges={edges} containerRef={{ current: chartContainer }} contentWidth={1000} />);
    });

    // At rest all 3 arrows are in the 0.72 background group
    expect(container!.querySelector('g[data-arrow-group="background"]')?.getAttribute('opacity')).toBe('0.72');
    expect(container!.querySelectorAll('path[data-highlighted="true"]')).toHaveLength(0);

    // Hover bar B -> A->B (predecessor) and B->C (successor) highlight; X->Y dims to 0.15
    await act(async () => {
      barB.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });

    const bgGroup = container!.querySelector('g[data-arrow-group="background"]')!;
    expect(bgGroup.getAttribute('opacity')).toBe('0.15');
    expect(bgGroup.querySelector('path[data-arrow-source="X"][data-arrow-target="Y"]')).not.toBeNull();
    expect(
      container!.querySelector('path[data-arrow-source="A"][data-arrow-target="B"]')?.getAttribute('data-highlighted'),
    ).toBe('true');
    expect(
      container!.querySelector('path[data-arrow-source="B"][data-arrow-target="C"]')?.getAttribute('data-highlighted'),
    ).toBe('true');

    // Moving off B onto bar A highlights only A->B
    await act(async () => {
      barB.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: barA }));
      barA.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: barB }));
    });
    expect(
      container!.querySelector('path[data-arrow-source="A"][data-arrow-target="B"]')?.getAttribute('data-highlighted'),
    ).toBe('true');
    expect(bgGroup.querySelector('path[data-arrow-source="B"][data-arrow-target="C"]')).not.toBeNull();

    // Mouse leaving bar A restores rest state (0.72)
    await act(async () => {
      barA.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: chartContainer }));
    });
    expect(container!.querySelector('g[data-arrow-group="background"]')?.getAttribute('opacity')).toBe('0.72');
    expect(container!.querySelectorAll('path[data-highlighted="true"]')).toHaveLength(0);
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
      root!.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          depViolations={depViolations}
          contentWidth={1000}
        />,
      );
    });

    const title = container!.querySelector('svg g title');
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
      root!.render(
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

    const hitTarget = container!.querySelector('path[data-arrow-hit-target="A->T"]')!;
    expect(hitTarget.getAttribute('role')).toBe('button');
    expect(hitTarget.getAttribute('tabindex')).toBe('0');

    await act(async () => {
      hitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      hitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      hitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    expect(onSelectArrow).toHaveBeenCalledTimes(2);
    // Delete on an unselected arrow does not remove
    expect(onRemoveArrow).not.toHaveBeenCalled();

    // Now render as selected and press Delete / Backspace
    await act(async () => {
      root!.render(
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

    const selectedHitTarget = container!.querySelector('path[data-arrow-hit-target="A->T"]')!;
    expect(selectedHitTarget.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      selectedHitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      selectedHitTarget.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    });
    expect(onRemoveArrow).toHaveBeenCalledTimes(2);
    expect(onRemoveArrow).toHaveBeenCalledWith('A', 'T');
  });
});
