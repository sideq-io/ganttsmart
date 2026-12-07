import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildArrowGeometry,
  formatArrowTooltip,
  round,
  routeDependencyArrows,
  type DependencyArrowEdge,
  type DependencyEdge,
  type RoutedDependencyArrow,
} from '@/utils/dependencyArrows';

export const NORMAL_ARROW_COLOR_DARK = '#e4e4e7';
export const NORMAL_ARROW_COLOR_LIGHT = '#3f3f46';

function readIsLightTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('light');
}

interface Props {
  /** Arrows to draw, already rolled up to the visible bars */
  edges: DependencyEdge[];
  containerRef: React.RefObject<HTMLDivElement | null>;
  depViolations?: Map<string, string[]>;
  /** Explicit layout driver / SVG width matching the table content width */
  contentWidth?: number;
  /** Layout drivers — ensure arrows recompute on zoom or column changes even if table width stays viewport-padded */
  dayWidth?: number;
  fixedColsWidth?: number;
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

export default memo(function DependencyArrows({
  edges,
  containerRef,
  depViolations,
  contentWidth,
  dayWidth,
  fixedColsWidth,
  selectedArrow,
  onSelectArrow,
  onRemoveArrow,
  hoveredTaskId,
  isConnecting = false,
}: Props) {
  const [arrows, setArrows] = useState<(RoutedDependencyArrow & Arrow)[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [isLightTheme, setIsLightTheme] = useState(readIsLightTheme);
  const [domHoveredTaskId, setDomHoveredTaskId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setIsLightTheme(root.classList.contains('light'));
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (hoveredTaskId !== undefined) return;
    const container = containerRef.current;
    if (!container) return;

    const handleMouseOver = (e: MouseEvent) => {
      const bar = (e.target as Element | null)?.closest?.('[data-task-bar]');
      const id = bar?.getAttribute('data-task-bar') ?? null;
      if (id !== null) {
        setDomHoveredTaskId((prev) => (prev === id ? prev : id));
      }
    };

    const handleMouseOut = (e: MouseEvent) => {
      const targetBar = (e.target as Element | null)?.closest?.('[data-task-bar]');
      if (!targetBar) return;
      const relatedBar = (e.relatedTarget as Element | null)?.closest?.('[data-task-bar]');
      if (relatedBar === targetBar) return;
      const nextId = relatedBar?.getAttribute('data-task-bar') ?? null;
      setDomHoveredTaskId((prev) => (prev === nextId ? prev : nextId));
    };

    container.addEventListener('mouseover', handleMouseOver);
    container.addEventListener('mouseout', handleMouseOut);
    return () => {
      container.removeEventListener('mouseover', handleMouseOver);
      container.removeEventListener('mouseout', handleMouseOut);
    };
  }, [containerRef, hoveredTaskId]);

  const normalColor = isLightTheme ? NORMAL_ARROW_COLOR_LIGHT : NORMAL_ARROW_COLOR_DARK;

  const computeArrows = useCallback(() => {
    void dayWidth;
    void fixedColsWidth;
    const container = containerRef.current;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    const barRects = new Map<string, DOMRect>();
    for (const el of container.querySelectorAll('[data-task-bar]')) {
      const id = el.getAttribute('data-task-bar');
      if (id) barRects.set(id, el.getBoundingClientRect());
    }

    const rawArrows: Arrow[] = [];

    for (const edge of edges) {
      const fromRect = barRects.get(edge.sourceId);
      const toRect = barRects.get(edge.targetId);
      if (!fromRect || !toRect) continue;

      // Violated when any dependency behind this arrow has the blocked task starting before its blocker is due
      const conflictCount = edge.members.filter((m) => depViolations?.get(m.targetId)?.includes(m.sourceId)).length;
      const violated = conflictCount > 0;

      rawArrows.push({
        fromX: fromRect.right - containerRect.left,
        fromY: fromRect.top + fromRect.height / 2 - containerRect.top,
        toX: toRect.left - containerRect.left,
        toY: toRect.top + toRect.height / 2 - containerRect.top,
        sourceId: edge.sourceId,
        targetId: edge.targetId,
        violated,
        conflictCount,
        crossProject: edge.crossProject,
        members: edge.members,
      });
    }

    const routed = routeDependencyArrows(rawArrows);
    setArrows(routed);
    const table = container.querySelector('table');
    const computedWidth = contentWidth ?? (table ? table.offsetWidth : container.clientWidth);
    const computedHeight = table ? table.offsetHeight : container.clientHeight;
    setSize({ width: computedWidth, height: computedHeight });
  }, [edges, containerRef, depViolations, contentWidth, dayWidth, fixedColsWidth]);

  useEffect(() => {
    // Initial compute after paint
    const frame = requestAnimationFrame(computeArrows);

    const container = containerRef.current;
    if (!container) return () => cancelAnimationFrame(frame);

    const observer = new ResizeObserver(computeArrows);
    observer.observe(container);
    // The container is a block element, so its box stays the viewport width while
    // the chart grows sideways. Observe the table too, otherwise zooming and
    // switching time scale move the bars without recomputing the arrows.
    const table = container.querySelector('table');
    if (table) observer.observe(table);
    window.addEventListener('resize', computeArrows);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', computeArrows);
    };
  }, [computeArrows, containerRef]);

  const effectiveHoveredTaskId = hoveredTaskId !== undefined ? hoveredTaskId : domHoveredTaskId;
  const hasSelection = Boolean(selectedArrow);
  const hasHoveredArrows =
    !hasSelection &&
    !isConnecting &&
    Boolean(effectiveHoveredTaskId) &&
    arrows.some((a) => a.sourceId === effectiveHoveredTaskId || a.targetId === effectiveHoveredTaskId);
  const hasActiveFocus = hasSelection || hasHoveredArrows;

  const isArrowFocused = useCallback(
    (a: Arrow) => {
      if (selectedArrow) {
        return a.sourceId === selectedArrow.sourceId && a.targetId === selectedArrow.targetId;
      }
      if (hasHoveredArrows && effectiveHoveredTaskId) {
        return a.sourceId === effectiveHoveredTaskId || a.targetId === effectiveHoveredTaskId;
      }
      return false;
    },
    [selectedArrow, hasHoveredArrows, effectiveHoveredTaskId],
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

  // Deduplicate junctions so stacked translucent circles don't compound alpha
  const { backgroundJunctions, foregroundJunctions } = useMemo(() => {
    const map = new Map<
      string,
      {
        x: number;
        y: number;
        participating: (RoutedDependencyArrow & Arrow)[];
      }
    >();

    for (const arrow of arrows) {
      for (const j of arrow.junctions ?? []) {
        const key = `${round(j.x)}|${round(j.y)}`;
        let entry = map.get(key);
        if (!entry) {
          entry = { x: j.x, y: j.y, participating: [] };
          map.set(key, entry);
        }
        entry.participating.push(arrow);
      }
    }

    const bg: typeof map extends Map<string, infer V> ? V[] : never = [];
    const fg: typeof map extends Map<string, infer V> ? V[] : never = [];
    for (const entry of map.values()) {
      if (entry.participating.some((a) => isArrowFocused(a))) fg.push(entry);
      else bg.push(entry);
    }
    return { backgroundJunctions: bg, foregroundJunctions: fg };
  }, [arrows, isArrowFocused]);

  if (arrows.length === 0) return null;

  const renderJunctionCircle = (
    junction: { x: number; y: number; participating: (RoutedDependencyArrow & Arrow)[] },
    focused: boolean,
  ) => {
    const relevant = focused ? junction.participating.filter((a) => isArrowFocused(a)) : junction.participating;
    const hasViolated = relevant.some((a) => a.violated);
    const hasCross = relevant.some((a) => a.crossProject);
    const color = hasViolated ? '#f97316' : hasCross ? '#8b5cf6' : normalColor;
    const r = focused ? 3.5 : 2.75;
    const cx = round(junction.x);
    const cy = round(junction.y);

    return (
      <circle
        key={`${cx}|${cy}`}
        data-arrow-junction
        cx={cx}
        cy={cy}
        r={r}
        fill={color}
        className="pointer-events-none transition-[r] duration-150"
      />
    );
  };

  return (
    // z-[1] keeps arrows under the task bars (z-[2]) while still painting over the
    // today line, which shares z-[1] but comes earlier in the DOM
    <svg
      className="absolute top-0 left-0 pointer-events-none z-[1]"
      width={contentWidth ?? size.width}
      height={size.height}
      style={{ overflow: 'visible' }}
    >
      {/* Non-focused arrows and their junctions share a single group opacity so shared trunks never double-darken */}
      {backgroundArrows.length > 0 && (
        <g data-arrow-group="background" opacity={hasActiveFocus ? 0.15 : 0.72}>
          {backgroundArrows.map((a) => (
            <ArrowPathItem
              key={`${a.sourceId}->${a.targetId}`}
              arrow={a}
              normalColor={normalColor}
              isSelected={false}
              isHighlighted={false}
              onSelectArrow={onSelectArrow}
              onRemoveArrow={onRemoveArrow}
            />
          ))}
          {backgroundJunctions.map((j) => renderJunctionCircle(j, false))}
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
            onSelectArrow={onSelectArrow}
            onRemoveArrow={onRemoveArrow}
          />
        );
      })}
      {foregroundJunctions.map((j) => renderJunctionCircle(j, true))}
    </svg>
  );
});
