import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useState } from 'react';
import {
  buildArrowGeometry,
  buildBarRectIndex,
  formatArrowTooltip,
  isValidBarRect,
  resolveBarPair,
  routeDependencyArrows,
  type BarRect,
  type DependencyArrowEdge,
  type DependencyEdge,
  type ObstacleRect,
  type RoutedDependencyArrow,
} from '@/utils/dependencyArrows';

export const NORMAL_ARROW_COLOR_DARK = '#e4e4e7';
export const NORMAL_ARROW_COLOR_LIGHT = '#3f3f46';

function readIsLightTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('light');
}

export interface ActiveBarDrag {
  rowKey: string;
  id: string;
  /** Bar left offset relative to `timelineLeft` (px) */
  barLeft: number;
  /** Bar right offset relative to `timelineLeft` (px) */
  barRight: number;
}

interface Props {
  /** Arrows to draw, already rolled up to the visible bars */
  edges: DependencyEdge[];
  containerRef: React.RefObject<HTMLDivElement | null>;
  depViolations?: Map<string, string[]>;
  /** Model-driven bar coordinates (eliminates DOM getBoundingClientRect scans) */
  bars?: readonly BarRect[];
  /** Per-row obstacle rects (bars, narrow-bar labels, milestone pills) */
  obstacles?: readonly ObstacleRect[];
  /** Left X edge of the timeline area (`fixedColsWidth`); used for `minX` clamping and SVG `clipPath` */
  timelineLeft?: number;
  /** Explicit layout driver / SVG width matching the table content width */
  contentWidth?: number;
  /** Explicit SVG height matching model cumulative row heights */
  contentHeight?: number;
  /** Layout drivers — ensure DOM-fallback arrows recompute on zoom or column changes */
  dayWidth?: number;
  fixedColsWidth?: number;
  /** Active bar drag state updated via `rAF` for smooth live arrow tracking */
  activeBarDrag?: ActiveBarDrag | null;
  selectedArrow?: { sourceId: string; targetId: string } | null;
  onSelectArrow?: (sourceId: string, targetId: string) => void;
  onRemoveArrow?: (sourceId: string, targetId: string) => void;
  /** Optional controlled bar hover id (falls back to delegated hover tracking on containerRef) */
  hoveredTaskId?: string | null;
  /** Suppresses bar-hover arrow highlight while dragging a new dependency connection */
  isConnecting?: boolean;
}

interface Arrow extends DependencyArrowEdge {
  violated: boolean;
  conflictCount: number;
  crossProject: boolean;
  members: Array<{ sourceId: string; targetId: string }>;
}

interface ArrowPathProps {
  arrow: RoutedDependencyArrow & Arrow;
  normalColor: string;
  isSelected: boolean;
  isHighlighted: boolean;
  onSelectArrow?: (sourceId: string, targetId: string) => void;
  onRemoveArrow?: (sourceId: string, targetId: string) => void;
}

function ArrowPathItem({
  arrow: a,
  normalColor,
  isSelected,
  isHighlighted,
  onSelectArrow,
  onRemoveArrow,
}: ArrowPathProps) {
  const color = a.violated ? '#f97316' : a.crossProject ? '#8b5cf6' : normalColor;

  // Solid subtle stroke for normal dependencies; dashed for violated and cross-project
  const strokeDasharray = a.violated ? '8 4' : a.crossProject ? '4 3' : undefined;
  const strokeWidth = isSelected
    ? a.violated
      ? 3
      : 2.5
    : isHighlighted
      ? a.violated
        ? 2.5
        : 2
      : a.violated
        ? 2
        : 1.5;

  const { stemPath, headPath } = buildArrowGeometry(a.path, a.toX, a.toY);
  const tooltip = formatArrowTooltip(a);

  return (
    <g>
      <title>{tooltip}</title>
      {/* Transparent hit-target path for pointer/keyboard selection; excluded from image export */}
      <path
        d={stemPath}
        fill="none"
        stroke="transparent"
        strokeWidth={8}
        data-export-hide
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        aria-label={`Dependency: ${tooltip}`}
        className="dep-arrow-hit pointer-events-auto cursor-pointer outline-none"
        onClick={(e) => {
          e.stopPropagation();
          onSelectArrow?.(a.sourceId, a.targetId);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            onSelectArrow?.(a.sourceId, a.targetId);
          } else if ((e.key === 'Delete' || e.key === 'Backspace') && isSelected && onRemoveArrow) {
            e.preventDefault();
            e.stopPropagation();
            onRemoveArrow(a.sourceId, a.targetId);
          }
        }}
        data-arrow-hit-target={`${a.sourceId}->${a.targetId}`}
      />
      {/* Subtle 3px bg-primary halo on unavoidable bar/obstacle crossings */}
      {a.hasObstacleCrossing && (
        <path
          d={stemPath}
          fill="none"
          stroke="var(--color-bg-primary)"
          strokeWidth={strokeWidth + 3}
          strokeLinecap="round"
          strokeLinejoin="round"
          data-arrow-halo="true"
          className="pointer-events-none"
        />
      )}
      {/* Visual arrow stem */}
      <path
        d={stemPath}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeDasharray={strokeDasharray}
        data-arrow-source={a.sourceId}
        data-arrow-target={a.targetId}
        data-cross-project={a.crossProject ? 'true' : undefined}
        data-selected={isSelected ? 'true' : undefined}
        data-highlighted={isHighlighted ? 'true' : undefined}
        className="pointer-events-none transition-[stroke-width] duration-150"
      />
      {/* Explicit triangle arrowhead */}
      <path
        d={headPath}
        fill={color}
        data-arrow-head={`${a.sourceId}->${a.targetId}`}
        className="pointer-events-none"
      />
    </g>
  );
}

function buildRawArrows(
  edges: DependencyEdge[],
  bars: readonly BarRect[],
  depViolations?: Map<string, string[]>,
): Arrow[] {
  const index = buildBarRectIndex(bars);
  const rawArrows: Arrow[] = [];

  for (const edge of edges) {
    const resolved = resolveBarPair(edge.sourceId, edge.targetId, index);
    if (!resolved) continue;

    const { source, target } = resolved;
    const conflictCount = edge.members.filter((m) => depViolations?.get(m.targetId)?.includes(m.sourceId)).length;

    rawArrows.push({
      fromX: source.right,
      fromY: source.centerY,
      toX: target.left,
      toY: target.centerY,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      violated: conflictCount > 0,
      conflictCount,
      crossProject: edge.crossProject,
      members: edge.members,
    });
  }

  return rawArrows;
}

export default memo(function DependencyArrows({
  edges,
  containerRef,
  depViolations,
  bars,
  obstacles,
  timelineLeft,
  contentWidth,
  contentHeight,
  dayWidth,
  fixedColsWidth,
  activeBarDrag,
  selectedArrow,
  onSelectArrow,
  onRemoveArrow,
  hoveredTaskId,
  isConnecting = false,
}: Props) {
  const isModelDriven = bars !== undefined;
  const [domArrows, setDomArrows] = useState<(RoutedDependencyArrow & Arrow)[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [isLightTheme, setIsLightTheme] = useState(readIsLightTheme);
  const [domHoveredTask, setDomHoveredTask] = useState<{ id: string; rowKey: string | null } | null>(null);

  const rawClipId = useId();
  const clipId = `dep-arrows-clip-${rawClipId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setIsLightTheme(root.classList.contains('light'));
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (hoveredTaskId !== undefined) return;
    const container = containerRef.current;
    if (!container) return;

    const readHovered = (bar: Element | null): { id: string; rowKey: string | null } | null => {
      const id = bar?.getAttribute('data-task-bar') ?? null;
      if (!id) return null;
      const rowKey =
        bar?.getAttribute('data-bar-row-key') ?? bar?.closest('[data-row-key]')?.getAttribute('data-row-key') ?? null;
      return { id, rowKey };
    };

    const handleMouseOver = (e: MouseEvent) => {
      const bar = (e.target as Element | null)?.closest('[data-task-bar]') ?? null;
      const next = readHovered(bar);
      if (next !== null) {
        setDomHoveredTask((prev) => (prev && prev.id === next.id && prev.rowKey === next.rowKey ? prev : next));
      }
    };

    const handleMouseOut = (e: MouseEvent) => {
      const targetBar = (e.target as Element | null)?.closest('[data-task-bar]');
      if (!targetBar) return;
      const relatedBar = (e.relatedTarget as Element | null)?.closest('[data-task-bar]') ?? null;
      if (relatedBar === targetBar) return;
      const next = readHovered(relatedBar);
      setDomHoveredTask((prev) => {
        if (prev === null && next === null) return prev;
        if (prev && next && prev.id === next.id && prev.rowKey === next.rowKey) return prev;
        return next;
      });
    };

    container.addEventListener('mouseover', handleMouseOver);
    container.addEventListener('mouseout', handleMouseOut);
    return () => {
      container.removeEventListener('mouseover', handleMouseOver);
      container.removeEventListener('mouseout', handleMouseOut);
    };
  }, [containerRef, hoveredTaskId]);

  const normalColor = isLightTheme ? NORMAL_ARROW_COLOR_LIGHT : NORMAL_ARROW_COLOR_DARK;

  const effectiveTimelineLeft = timelineLeft ?? fixedColsWidth;
  const minX = effectiveTimelineLeft !== undefined ? effectiveTimelineLeft + 2 : undefined;

  // Synchronous model-driven routing (zero DOM scans, zero 1-frame zoom lag, smooth rAF drag tracking)
  const modelArrows = useMemo(() => {
    if (!bars) return null;
    if (edges.length === 0) return [];

    const xBase = effectiveTimelineLeft ?? 0;
    const effectiveBars =
      activeBarDrag !== undefined && activeBarDrag !== null
        ? bars.map((b) =>
            b.rowKey === activeBarDrag.rowKey
              ? {
                  ...b,
                  left: xBase + activeBarDrag.barLeft,
                  right: xBase + activeBarDrag.barRight,
                }
              : b,
          )
        : bars;

    const rawArrows = buildRawArrows(edges, effectiveBars, depViolations);
    return routeDependencyArrows(rawArrows, {
      ...(minX !== undefined ? { minX } : {}),
      ...(obstacles !== undefined ? { obstacles } : {}),
    });
  }, [bars, edges, activeBarDrag, effectiveTimelineLeft, depViolations, minX, obstacles]);

  // DOM fallback measurement (only when `bars` is omitted, e.g. standalone component tests)
  const computeDomArrows = useCallback(() => {
    if (isModelDriven || (dayWidth ?? 0) < 0 || (fixedColsWidth ?? 0) < 0) return;
    const container = containerRef.current;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    const collectedBars: BarRect[] = [];
    let idx = 0;
    for (const el of container.querySelectorAll('[data-task-bar]')) {
      const id = el.getAttribute('data-task-bar');
      if (!id) continue;
      const rect = el.getBoundingClientRect();
      const left = rect.left - containerRect.left;
      const right = rect.right - containerRect.left;
      const top = rect.top - containerRect.top;
      const bottom = rect.bottom - containerRect.top;
      if (!isValidBarRect({ left, right, top, bottom })) continue;

      const rowKey =
        el.getAttribute('data-bar-row-key') ??
        el.closest('[data-row-key]')?.getAttribute('data-row-key') ??
        `${id}#${String(idx++)}`;
      collectedBars.push({
        rowKey,
        id,
        left,
        right,
        top,
        bottom,
        centerY: (top + bottom) / 2,
      });
    }

    const rawArrows = buildRawArrows(edges, collectedBars, depViolations);
    const routed = routeDependencyArrows(rawArrows, {
      ...(minX !== undefined ? { minX } : {}),
      ...(obstacles !== undefined ? { obstacles } : {}),
    });
    setDomArrows(routed);

    const table = container.querySelector('table');
    const computedWidth = contentWidth ?? (table ? table.offsetWidth : container.clientWidth);
    const computedHeight = contentHeight ?? (table ? table.offsetHeight : container.clientHeight);
    setSize({ width: computedWidth, height: computedHeight });
  }, [
    isModelDriven,
    edges,
    containerRef,
    depViolations,
    contentWidth,
    contentHeight,
    dayWidth,
    fixedColsWidth,
    minX,
    obstacles,
  ]);

  useLayoutEffect(() => {
    if (isModelDriven && contentWidth !== undefined && contentHeight !== undefined) {
      return;
    }

    if (!isModelDriven) {
      computeDomArrows();
    }

    const container = containerRef.current;
    if (!container) return;

    const updateSizeOnly = () => {
      const table = container.querySelector('table');
      const computedWidth = contentWidth ?? (table ? table.offsetWidth : container.clientWidth);
      const computedHeight = contentHeight ?? (table ? table.offsetHeight : container.clientHeight);
      setSize((prev) =>
        prev.width === computedWidth && prev.height === computedHeight
          ? prev
          : { width: computedWidth, height: computedHeight },
      );
    };

    if (isModelDriven) {
      updateSizeOnly();
    }

    let rafId: number | null = null;
    let scheduled = false;
    const scheduleRecompute = () => {
      if (scheduled) return;
      scheduled = true;
      rafId = requestAnimationFrame(() => {
        scheduled = false;
        rafId = null;
        if (isModelDriven) updateSizeOnly();
        else computeDomArrows();
      });
    };

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleRecompute) : null;
    observer?.observe(container);
    const table = container.querySelector('table');
    if (table) observer?.observe(table);
    window.addEventListener('resize', scheduleRecompute);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      scheduled = false;
      observer?.disconnect();
      window.removeEventListener('resize', scheduleRecompute);
    };
  }, [isModelDriven, computeDomArrows, containerRef, contentWidth, contentHeight]);

  const arrows = modelArrows ?? domArrows;

  const matchesHoveredBar = useCallback(
    (a: Arrow): boolean => {
      if (hoveredTaskId !== undefined) {
        return hoveredTaskId !== null && (a.sourceId === hoveredTaskId || a.targetId === hoveredTaskId);
      }
      if (!domHoveredTask) return false;
      const { id, rowKey } = domHoveredTask;
      return (
        a.sourceId === id || a.targetId === id || (rowKey !== null && (a.sourceId === rowKey || a.targetId === rowKey))
      );
    },
    [hoveredTaskId, domHoveredTask],
  );

  const hasSelection = Boolean(selectedArrow);
  const hasHoveredArrows = !hasSelection && !isConnecting && arrows.some(matchesHoveredBar);
  const hasActiveFocus = hasSelection || hasHoveredArrows;

  const isArrowFocused = useCallback(
    (a: Arrow) => {
      if (selectedArrow) {
        return a.sourceId === selectedArrow.sourceId && a.targetId === selectedArrow.targetId;
      }
      if (hasHoveredArrows) {
        return matchesHoveredBar(a);
      }
      return false;
    },
    [selectedArrow, hasHoveredArrows, matchesHoveredBar],
  );

  const { backgroundArrows, foregroundArrows } = useMemo(() => {
    const bg: (RoutedDependencyArrow & Arrow)[] = [];
    const fg: (RoutedDependencyArrow & Arrow)[] = [];
    for (const a of arrows) {
      if (isArrowFocused(a)) fg.push(a);
      else bg.push(a);
    }
    return { backgroundArrows: bg, foregroundArrows: fg };
  }, [arrows, isArrowFocused]);

  if (arrows.length === 0) return null;

  const svgWidth = Math.max(0, contentWidth ?? size.width);
  const svgHeight = Math.max(0, contentHeight ?? size.height);
  const shouldClip =
    effectiveTimelineLeft !== undefined && effectiveTimelineLeft > 0 && svgWidth > effectiveTimelineLeft;

  return (
    // z-[1] keeps arrows under the task bars (z-[2]) while still painting over the
    // today line, which shares z-[1] but comes earlier in the DOM
    <svg
      className="absolute top-0 left-0 pointer-events-none z-[1]"
      width={svgWidth}
      height={svgHeight}
      style={{ overflow: 'visible' }}
    >
      {shouldClip && (
        <defs>
          <clipPath id={clipId}>
            <rect
              x={effectiveTimelineLeft}
              y={0}
              width={Math.max(0, svgWidth - effectiveTimelineLeft)}
              height={svgHeight}
            />
          </clipPath>
        </defs>
      )}
      <g clipPath={shouldClip ? `url(#${clipId})` : undefined}>
        {/* Non-focused arrows share a single group opacity so overlapping segments never double-darken */}
        {backgroundArrows.length > 0 && (
          <g data-arrow-group="background" opacity={hasActiveFocus ? 0.15 : 0.72}>
            {backgroundArrows.map((a) => (
              <ArrowPathItem
                key={`${a.sourceId}->${a.targetId}`}
                arrow={a}
                normalColor={normalColor}
                isSelected={false}
                isHighlighted={false}
                {...(onSelectArrow ? { onSelectArrow } : {})}
                {...(onRemoveArrow ? { onRemoveArrow } : {})}
              />
            ))}
          </g>
        )}
        {foregroundArrows.map((a) => {
          const isSelected = Boolean(
            selectedArrow && selectedArrow.sourceId === a.sourceId && selectedArrow.targetId === a.targetId,
          );
          return (
            <ArrowPathItem
              key={`${a.sourceId}->${a.targetId}`}
              arrow={a}
              normalColor={normalColor}
              isSelected={isSelected}
              isHighlighted={!isSelected}
              {...(onSelectArrow ? { onSelectArrow } : {})}
              {...(onRemoveArrow ? { onRemoveArrow } : {})}
            />
          );
        })}
      </g>
    </svg>
  );
});
