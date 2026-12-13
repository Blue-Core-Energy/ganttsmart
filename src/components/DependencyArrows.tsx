import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useState } from 'react';
import { compact } from '@/utils/compact';
import {
  buildArrowGeometry,
  buildBarRectIndex,
  buildMilestoneArrowStem,
  formatArrowTooltip,
  resolveBarPair,
  routeDependencyArrows,
  stripMilestoneAnchorSuffix,
  type ArrowEntrySide,
  type ArrowExitSide,
  type BarRect,
  type DependencyArrowEdge,
  type DependencyEdge,
  type DependencyEdgeKind,
  type ObstacleRect,
  type RoutedDependencyArrow,
} from '@/utils/dependencyArrows';

export const NORMAL_ARROW_COLOR_DARK = '#e4e4e7';
export const NORMAL_ARROW_COLOR_LIGHT = '#3f3f46';
export const PROJECT_ARROW_COLOR_DARK = '#8b5cf6';
export const PROJECT_ARROW_COLOR_LIGHT = '#7c3aed';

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
  /** Model-driven bar coordinates */
  bars: readonly BarRect[];
  /** Inline project milestone diamond anchors for milestone-anchored project dependencies */
  milestoneAnchors?: readonly BarRect[];
  /** Per-row obstacle rects (bars, narrow-bar labels, milestone pills) */
  obstacles?: readonly ObstacleRect[];
  /** Left X edge of the timeline area (`fixedColsWidth`); used for `minX` clamping and SVG `clipPath` */
  timelineLeft?: number;
  /** Explicit layout driver / SVG width matching the table content width */
  contentWidth?: number;
  /** Explicit SVG height matching model cumulative row heights */
  contentHeight?: number;
  fixedColsWidth?: number;
  /** Active bar drag state updated via `rAF` for smooth live arrow tracking */
  activeBarDrag?: ActiveBarDrag | null;
  selectedArrow?: { sourceId: string; targetId: string; kind?: DependencyEdgeKind } | null;
  onSelectArrow?: (sourceId: string, targetId: string, kind?: DependencyEdgeKind) => void;
  onRemoveArrow?: (sourceId: string, targetId: string) => void;
  /** Optional controlled bar hover id (falls back to delegated hover tracking on containerRef) */
  hoveredTaskId?: string | null;
  /** Suppresses bar-hover arrow highlight while dragging a new dependency connection */
  isConnecting?: boolean;
  /** Active row height in px for row-divider gutter routing (defaults to ROW_HEIGHT). */
  rowHeight?: number;
  /** Active bar height in px for gutter lane clearance (defaults to BAR_HEIGHT). */
  barHeight?: number;
  /** Edges along the zero-float critical path (`sourceId->targetId`) */
  criticalEdgeKeys?: ReadonlySet<string> | undefined;
  /** Whether Critical Path highlighting mode is active */
  showCriticalPath?: boolean;
}

interface Arrow extends DependencyArrowEdge {
  kind: DependencyEdgeKind;
  violated: boolean;
  conflictCount: number;
  crossProject: boolean;
  sourceLabel?: string;
  targetLabel?: string;
  fromAnchor?: string;
  toAnchor?: string;
  readOnly?: boolean;
  members: Array<{ sourceId: string; targetId: string; violated?: boolean }>;
}

interface ArrowPathProps {
  arrow: RoutedDependencyArrow & Arrow;
  normalColor: string;
  criticalColor: string;
  projectColor: string;
  isSelected: boolean;
  isHighlighted: boolean;
  isCritical: boolean;
  onSelectArrow?: ((sourceId: string, targetId: string, kind?: DependencyEdgeKind) => void) | undefined;
  onRemoveArrow?: ((sourceId: string, targetId: string) => void) | undefined;
}

function arrowReactKey(a: Arrow): string {
  return a.kind === 'project'
    ? `${a.kind}:${a.sourceId}:${a.fromAnchor ?? 'end'}->${a.targetId}:${a.toAnchor ?? 'start'}`
    : `${a.kind}:${a.sourceId}->${a.targetId}`;
}

function ArrowPathItem({
  arrow: a,
  normalColor,
  criticalColor,
  projectColor,
  isSelected,
  isHighlighted,
  isCritical,
  onSelectArrow,
  onRemoveArrow,
}: ArrowPathProps) {
  if (a.kind === 'milestone') {
    const msColor = 'var(--color-milestone)';
    const msWidth = isHighlighted ? 1.75 : 1.25;
    const msStemPath = buildMilestoneArrowStem(a.path, a.toX);
    const ringCx = Math.round((a.toX - 2.5) * 10) / 10;
    const ringCy = Math.round(a.toY * 10) / 10;

    return (
      <g className="pointer-events-none">
        {a.hasObstacleCrossing && (
          <path
            d={msStemPath}
            fill="none"
            stroke="var(--color-bg-primary)"
            strokeWidth={msWidth + 3}
            strokeLinecap="round"
            strokeLinejoin="round"
            data-arrow-halo="true"
            className="pointer-events-none"
          />
        )}
        <path
          d={msStemPath}
          fill="none"
          stroke={msColor}
          strokeWidth={msWidth}
          strokeDasharray="3 3"
          data-arrow-kind="milestone"
          data-arrow-source={a.sourceId}
          data-arrow-target={a.targetId}
          data-highlighted={isHighlighted ? 'true' : undefined}
          className="pointer-events-none transition-[stroke-width] duration-150"
        />
        <circle
          cx={ringCx}
          cy={ringCy}
          r={2.5}
          fill="var(--color-bg-primary)"
          stroke={msColor}
          strokeWidth={msWidth}
          data-milestone-arrow-terminus={`${a.sourceId}->${a.targetId}`}
          className="pointer-events-none"
        />
      </g>
    );
  }

  const isProjectArrow = a.kind === 'project';
  const color = a.violated
    ? '#f97316'
    : isProjectArrow
      ? projectColor
      : a.crossProject
        ? '#8b5cf6'
        : isCritical
          ? criticalColor
          : normalColor;

  // Solid subtle stroke for normal dependencies; dashed for violated, cross-project, and project links
  const strokeDasharray = a.violated ? '8 4' : isProjectArrow || a.crossProject ? '4 3' : undefined;
  const strokeWidth = isSelected
    ? isCritical || a.violated
      ? 3
      : 2.5
    : isCritical
      ? 2.5
      : isHighlighted
        ? a.violated || isProjectArrow
          ? 2.5
          : 2
        : a.violated || isProjectArrow
          ? 2
          : 1.5;

  const { stemPath, headPath } = buildArrowGeometry(a.path, a.toX, a.toY, a.entrySide ?? 'left');
  const tooltip = formatArrowTooltip(a);
  const ariaLabel = isProjectArrow ? `Project dependency: ${tooltip}` : `Dependency: ${tooltip}`;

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
        aria-label={ariaLabel}
        className="dep-arrow-hit pointer-events-auto cursor-pointer"
        onClick={(e) => {
          e.stopPropagation();
          onSelectArrow?.(a.sourceId, a.targetId, a.kind);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            onSelectArrow?.(a.sourceId, a.targetId, a.kind);
          } else if (
            (e.key === 'Delete' || e.key === 'Backspace') &&
            isSelected &&
            !a.readOnly &&
            !isProjectArrow &&
            onRemoveArrow
          ) {
            e.preventDefault();
            e.stopPropagation();
            onRemoveArrow(a.sourceId, a.targetId);
          }
        }}
        data-arrow-hit-target={`${a.sourceId}->${a.targetId}`}
        data-arrow-kind={a.kind}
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
        data-arrow-kind={a.kind}
        data-arrow-from-side={isProjectArrow ? (a.fromSide ?? 'right') : undefined}
        data-arrow-to-side={isProjectArrow ? (a.entrySide ?? 'left') : undefined}
        data-cross-project={a.crossProject ? 'true' : undefined}
        data-read-only={a.readOnly || isProjectArrow ? 'true' : undefined}
        data-selected={isSelected ? 'true' : undefined}
        data-highlighted={isHighlighted ? 'true' : undefined}
        data-critical={isCritical ? 'true' : undefined}
        className="pointer-events-none transition-[stroke-width] duration-150"
      />
      {/* Explicit triangle arrowhead */}
      <path
        d={headPath}
        fill={color}
        data-arrow-head={`${a.sourceId}->${a.targetId}`}
        data-arrow-kind={a.kind}
        className="pointer-events-none"
      />
    </g>
  );
}

function stripProjectPrefix(id: string): string {
  return id.startsWith('proj:') ? id.slice(5) : id;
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

    const kind: DependencyEdgeKind = edge.kind ?? 'issue';
    const { source, target } = resolved;
    const fromSide: ArrowExitSide = edge.fromSide ?? 'right';
    const toSide: ArrowEntrySide = edge.toSide ?? 'left';
    const conflictCount = edge.members.filter((m) => {
      if (m.violated !== undefined) return m.violated;
      if (kind === 'issue') {
        return depViolations?.get(m.targetId)?.includes(m.sourceId) ?? false;
      }
      if (kind === 'project') {
        const rawTarget = stripProjectPrefix(m.targetId);
        const rawSource = stripProjectPrefix(m.sourceId);
        return (
          (depViolations?.get(rawTarget)?.includes(rawSource) ?? false) ||
          (depViolations?.get(m.targetId)?.includes(m.sourceId) ?? false)
        );
      }
      return false;
    }).length;

    rawArrows.push(
      compact({
        kind,
        fromSide: edge.fromSide,
        entrySide: edge.toSide,
        fromX: fromSide === 'left' ? source.left : source.right,
        fromY: source.centerY,
        toX: toSide === 'right' ? target.right : target.left,
        toY: target.centerY,
        targetLeft: target.left,
        targetRight: target.right,
        targetTop: target.top,
        targetBottom: target.bottom,
        sourceId: edge.sourceId,
        targetId: edge.targetId,
        violated: conflictCount > 0,
        conflictCount,
        crossProject: edge.crossProject,
        sourceLabel: edge.sourceLabel,
        targetLabel: edge.targetLabel,
        fromAnchor: edge.fromAnchor,
        toAnchor: edge.toAnchor,
        readOnly: edge.readOnly ?? (kind === 'project' ? true : undefined),
        members: edge.members,
      }),
    );
  }

  return rawArrows;
}

export default memo(function DependencyArrows({
  edges,
  containerRef,
  depViolations,
  bars,
  milestoneAnchors,
  obstacles,
  timelineLeft,
  contentWidth,
  contentHeight,
  fixedColsWidth,
  activeBarDrag,
  selectedArrow,
  onSelectArrow,
  onRemoveArrow,
  hoveredTaskId,
  isConnecting = false,
  rowHeight,
  barHeight,
  criticalEdgeKeys,
  showCriticalPath = false,
}: Props) {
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
  const criticalColor = isLightTheme ? '#e11d48' : '#f43f5e';
  const projectColor = isLightTheme ? PROJECT_ARROW_COLOR_LIGHT : PROJECT_ARROW_COLOR_DARK;

  const effectiveTimelineLeft = timelineLeft ?? fixedColsWidth;
  const minX = effectiveTimelineLeft !== undefined ? effectiveTimelineLeft + 2 : undefined;

  // Synchronous model-driven routing (zero DOM scans, zero 1-frame zoom lag, smooth rAF drag tracking)
  const arrows = useMemo(() => {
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

    const allBars =
      milestoneAnchors && milestoneAnchors.length > 0 ? [...effectiveBars, ...milestoneAnchors] : effectiveBars;
    const rawArrows = buildRawArrows(edges, allBars, depViolations);
    return routeDependencyArrows(rawArrows, compact({ minX, obstacles, rowHeight, barHeight }));
  }, [
    bars,
    milestoneAnchors,
    edges,
    activeBarDrag,
    effectiveTimelineLeft,
    depViolations,
    minX,
    obstacles,
    rowHeight,
    barHeight,
  ]);

  useLayoutEffect(() => {
    if (contentWidth !== undefined && contentHeight !== undefined) {
      return;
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

    updateSizeOnly();

    let rafId: number | null = null;
    let scheduled = false;
    const scheduleRecompute = () => {
      if (scheduled) return;
      scheduled = true;
      rafId = requestAnimationFrame(() => {
        scheduled = false;
        rafId = null;
        updateSizeOnly();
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
  }, [containerRef, contentWidth, contentHeight]);

  const matchesHoveredBar = useCallback(
    (a: Arrow): boolean => {
      const srcBase = stripMilestoneAnchorSuffix(a.sourceId);
      const dstBase = stripMilestoneAnchorSuffix(a.targetId);
      if (hoveredTaskId !== undefined) {
        return hoveredTaskId !== null && (srcBase === hoveredTaskId || dstBase === hoveredTaskId);
      }
      if (!domHoveredTask) return false;
      const { id, rowKey } = domHoveredTask;
      return srcBase === id || dstBase === id || (rowKey !== null && (srcBase === rowKey || dstBase === rowKey));
    },
    [hoveredTaskId, domHoveredTask],
  );

  const hasSelection = Boolean(selectedArrow);
  const hasHoveredArrows = !hasSelection && !isConnecting && arrows.some(matchesHoveredBar);
  const hasActiveFocus = hasSelection || hasHoveredArrows;

  const isArrowFocused = useCallback(
    (a: Arrow) => {
      if (selectedArrow) {
        return (
          a.sourceId === selectedArrow.sourceId &&
          a.targetId === selectedArrow.targetId &&
          (selectedArrow.kind === undefined || a.kind === selectedArrow.kind)
        );
      }
      if (hasHoveredArrows) {
        return matchesHoveredBar(a);
      }
      return false;
    },
    [selectedArrow, hasHoveredArrows, matchesHoveredBar],
  );

  const isArrowCritical = useCallback(
    (a: Arrow): boolean => {
      if (!showCriticalPath || !criticalEdgeKeys || criticalEdgeKeys.size === 0) return false;
      if (criticalEdgeKeys.has(`${a.sourceId}->${a.targetId}`)) return true;
      return a.members.some((m) => criticalEdgeKeys.has(`${m.sourceId}->${m.targetId}`));
    },
    [showCriticalPath, criticalEdgeKeys],
  );

  const { backgroundArrows, foregroundArrows } = useMemo(() => {
    const bg: (RoutedDependencyArrow & Arrow)[] = [];
    const fg: (RoutedDependencyArrow & Arrow)[] = [];
    for (const a of arrows) {
      const promote = hasActiveFocus ? isArrowFocused(a) : isArrowCritical(a);
      if (promote) fg.push(a);
      else bg.push(a);
    }
    return { backgroundArrows: bg, foregroundArrows: fg };
  }, [arrows, hasActiveFocus, isArrowFocused, isArrowCritical]);

  if (arrows.length === 0) return null;

  const backgroundOpacity = hasActiveFocus ? 0.15 : showCriticalPath ? 0.18 : 0.72;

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
          <g data-arrow-group="background" opacity={backgroundOpacity}>
            {backgroundArrows.map((a) => (
              <ArrowPathItem
                key={arrowReactKey(a)}
                arrow={a}
                normalColor={normalColor}
                criticalColor={criticalColor}
                projectColor={projectColor}
                isSelected={false}
                isHighlighted={false}
                isCritical={false}
                onSelectArrow={onSelectArrow}
                onRemoveArrow={onRemoveArrow}
              />
            ))}
          </g>
        )}
        {foregroundArrows.map((a) => {
          const isSelected = Boolean(
            a.kind !== 'milestone' &&
            selectedArrow &&
            selectedArrow.sourceId === a.sourceId &&
            selectedArrow.targetId === a.targetId &&
            (selectedArrow.kind === undefined || a.kind === selectedArrow.kind),
          );
          const isCritical = isArrowCritical(a);
          return (
            <ArrowPathItem
              key={arrowReactKey(a)}
              arrow={a}
              normalColor={normalColor}
              criticalColor={criticalColor}
              projectColor={projectColor}
              isSelected={isSelected}
              isHighlighted={hasActiveFocus && !isSelected}
              isCritical={isCritical}
              onSelectArrow={onSelectArrow}
              onRemoveArrow={onRemoveArrow}
            />
          );
        })}
      </g>
    </svg>
  );
});
