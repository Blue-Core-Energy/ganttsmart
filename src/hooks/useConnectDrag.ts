import { useCallback, useState } from 'react';
import type { Task } from '@/types';
import { wouldCreateDependencyCycle } from '@/utils/dependencies';
import {
  ARROWHEAD_TIP_GAP,
  buildArrowGeometry,
  buildArrowPath,
  routeDependencyArrows,
  type BarRect,
} from '@/utils/dependencyArrows';
import { useLatestRef } from '@/utils/useLatestRef';
import { useDragGesture } from './useDragGesture';

interface ConnectTarget {
  id: string;
  isCycle: boolean;
}

interface ConnectPreviewPath {
  stemPath: string;
  headPath: string;
  isCycle: boolean;
}

export interface ConnectPreview {
  target: ConnectTarget | null;
  previewPath: ConnectPreviewPath;
}

export interface UseConnectDragInput {
  layout: { bars: readonly BarRect[] };
  tasks: readonly Task[];
  onCreate: (sourceTaskId: string, targetTaskId: string) => Promise<void> | void;
  containerRef: React.RefObject<HTMLElement | null>;
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  frozenColsWidth?: number;
  stickyHeaderHeight?: number;
  rowHeight?: number;
}

export interface UseConnectDragResult {
  isConnecting: boolean;
  target: ConnectTarget | null;
  previewPath: ConnectPreviewPath | null;
  handleConnectStart: (taskId: string, direction: 'blocks' | 'blockedBy', e: React.MouseEvent) => void;
}

/**
 * Hit-test connectable issue bars in model coordinates (the same bar list `<DependencyArrows>` reads).
 * Non-issue bars (`connectable === false`, e.g. project summary / project / initiative bars) and
 * `excludeId` (self-connection) are ignored.
 */
export function hitTestBars(bars: readonly BarRect[], x: number, y: number, excludeId?: string): BarRect | null {
  for (const bar of bars) {
    if (bar.connectable === false) continue;
    if (excludeId !== undefined && bar.id === excludeId) continue;
    if (x >= bar.left && x <= bar.right && y >= bar.top && y <= bar.bottom) {
      return bar;
    }
  }
  return null;
}

/**
 * Pure connect-drag preview derivation: resolves the target bar under `(pointerX, pointerY)`,
 * checks whether linking it would create a dependency cycle, and computes the snapped SVG stem
 * and arrowhead paths from the layout bar list.
 */
export function resolveConnectPreview({
  bars,
  tasks,
  sourceId,
  sourceRowKey,
  direction,
  pointerX,
  pointerY,
  allowTargetHitTest = true,
  rowHeight,
}: {
  bars: readonly BarRect[];
  tasks: readonly Task[];
  sourceId: string;
  sourceRowKey?: string | null;
  direction: 'blocks' | 'blockedBy';
  pointerX: number;
  pointerY: number;
  allowTargetHitTest?: boolean;
  rowHeight?: number;
}): ConnectPreview | null {
  const sourceBar =
    (sourceRowKey ? bars.find((b) => b.rowKey === sourceRowKey) : undefined) ?? bars.find((b) => b.id === sourceId);
  if (!sourceBar) return null;

  const targetBar = allowTargetHitTest ? hitTestBars(bars, pointerX, pointerY, sourceId) : null;
  const isCycle = targetBar
    ? wouldCreateDependencyCycle(
        tasks,
        direction === 'blocks' ? sourceId : targetBar.id,
        direction === 'blocks' ? targetBar.id : sourceId,
      )
    : false;

  const target: ConnectTarget | null = targetBar ? { id: targetBar.id, isCycle } : null;

  let rawPath: string;
  let tipX: number;
  let tipY: number;
  let entrySide: 'left' | 'right' | 'top' | 'bottom' = 'left';

  if (targetBar) {
    const fromBar = direction === 'blocks' ? sourceBar : targetBar;
    const toBar = direction === 'blocks' ? targetBar : sourceBar;
    const [routed] = routeDependencyArrows(
      [
        {
          sourceId: fromBar.id,
          targetId: toBar.id,
          fromX: fromBar.right,
          fromY: fromBar.centerY,
          toX: toBar.left,
          toY: toBar.centerY,
          targetRight: toBar.right,
          targetTop: toBar.top,
          targetBottom: toBar.bottom,
        },
      ],
      rowHeight !== undefined ? { rowHeight } : undefined,
    );
    if (!routed) return null;
    rawPath = routed.path;
    tipX = routed.toX;
    tipY = routed.toY;
    entrySide = routed.entrySide ?? 'left';
  } else {
    const srcX = direction === 'blocks' ? sourceBar.right : sourceBar.left;
    const srcY = sourceBar.centerY;
    const endpoints =
      direction === 'blocks'
        ? { fromX: srcX, fromY: srcY, toX: pointerX, toY: pointerY }
        : { fromX: pointerX, fromY: pointerY, toX: srcX, toY: srcY };
    rawPath = buildArrowPath(endpoints, rowHeight !== undefined ? { rowHeight } : undefined);
    tipX = direction === 'blocks' ? endpoints.toX + ARROWHEAD_TIP_GAP : endpoints.toX;
    tipY = endpoints.toY;
  }

  const { stemPath, headPath } = buildArrowGeometry(rawPath, tipX, tipY, entrySide);

  return {
    target,
    previewPath: { stemPath, headPath, isCycle },
  };
}

function isPointerInVisibleTimeline(
  clientX: number,
  clientY: number,
  innerRect: DOMRect,
  scrollEl: HTMLElement | null | undefined,
  frozenColsWidth: number,
  stickyHeaderHeight: number,
): boolean {
  if (!scrollEl || scrollEl.clientWidth <= 0 || scrollEl.clientHeight <= 0) return true;
  const scrollRect = scrollEl.getBoundingClientRect();
  if (scrollRect.width <= 0 || scrollRect.height <= 0) return true;

  const minX = scrollRect.left + frozenColsWidth;
  const maxX = scrollRect.left + scrollEl.clientWidth;
  const minY = Math.max(scrollRect.top, innerRect.top) + stickyHeaderHeight;
  const maxY = scrollRect.top + scrollEl.clientHeight;
  return clientX >= minX && clientX <= maxX && clientY >= minY && clientY <= maxY;
}

/**
 * Model-driven dependency connect-drag hook. Reads bar rects from `layout.bars` instead of
 * `elementFromPoint` / `getBoundingClientRect` per bar and exposes declarative `previewPath`
 * and `target` state. `handleConnectStart` stays referentially stable across layout/task updates.
 */
export function useConnectDrag({
  layout,
  tasks,
  onCreate,
  containerRef,
  scrollContainerRef,
  frozenColsWidth = 0,
  stickyHeaderHeight = 0,
  rowHeight,
}: UseConnectDragInput): UseConnectDragResult {
  const layoutRef = useLatestRef(layout);
  const tasksRef = useLatestRef(tasks);
  const onCreateRef = useLatestRef(onCreate);
  const frozenColsWidthRef = useLatestRef(frozenColsWidth);
  const stickyHeaderHeightRef = useLatestRef(stickyHeaderHeight);
  const rowHeightRef = useLatestRef(rowHeight);
  const startConnectGesture = useDragGesture();

  const [dragState, setDragState] = useState<{
    active: boolean;
    target: ConnectTarget | null;
    previewPath: ConnectPreviewPath | null;
  }>({ active: false, target: null, previewPath: null });

  const handleConnectStart = useCallback(
    (taskId: string, direction: 'blocks' | 'blockedBy', e: React.MouseEvent) => {
      const container = containerRef.current;
      if (!container) return;

      const sourceRowKey =
        (e.currentTarget as Element | null)?.closest('[data-row-key]')?.getAttribute('data-row-key') ?? null;
      const sourceBar =
        (sourceRowKey ? layoutRef.current.bars.find((b) => b.rowKey === sourceRowKey) : undefined) ??
        layoutRef.current.bars.find((b) => b.id === taskId);
      if (!sourceBar) return;

      const reset = () => {
        setDragState((prev) =>
          !prev.active && prev.target === null && prev.previewPath === null
            ? prev
            : { active: false, target: null, previewPath: null },
        );
      };

      startConnectGesture({
        cursor: 'crosshair',
        onCleanup: reset,
        onMove: (ev) => {
          const el = containerRef.current;
          if (!el) return;
          const rect = el.getBoundingClientRect();
          const allowTargetHitTest = isPointerInVisibleTimeline(
            ev.clientX,
            ev.clientY,
            rect,
            scrollContainerRef?.current,
            frozenColsWidthRef.current,
            stickyHeaderHeightRef.current,
          );
          const preview = resolveConnectPreview({
            bars: layoutRef.current.bars,
            tasks: tasksRef.current,
            sourceId: taskId,
            sourceRowKey,
            direction,
            pointerX: ev.clientX - rect.left,
            pointerY: ev.clientY - rect.top,
            allowTargetHitTest,
            ...(rowHeightRef.current !== undefined ? { rowHeight: rowHeightRef.current } : {}),
          });
          if (!preview) return;
          setDragState((prev) => {
            if (
              prev.active &&
              prev.target?.id === preview.target?.id &&
              prev.target?.isCycle === preview.target?.isCycle &&
              prev.previewPath !== null &&
              prev.previewPath.stemPath === preview.previewPath.stemPath &&
              prev.previewPath.headPath === preview.previewPath.headPath &&
              prev.previewPath.isCycle === preview.previewPath.isCycle
            ) {
              return prev;
            }
            return {
              active: true,
              target: preview.target,
              previewPath: preview.previewPath,
            };
          });
        },
        onEnd: (ev) => {
          const el = containerRef.current;
          if (!el) return;
          const rect = el.getBoundingClientRect();
          if (
            !isPointerInVisibleTimeline(
              ev.clientX,
              ev.clientY,
              rect,
              scrollContainerRef?.current,
              frozenColsWidthRef.current,
              stickyHeaderHeightRef.current,
            )
          ) {
            return;
          }
          const targetBar = hitTestBars(layoutRef.current.bars, ev.clientX - rect.left, ev.clientY - rect.top, taskId);
          if (targetBar) {
            if (direction === 'blocks') {
              void onCreateRef.current(taskId, targetBar.id);
            } else {
              void onCreateRef.current(targetBar.id, taskId);
            }
          }
        },
      });

      setDragState({ active: true, target: null, previewPath: null });
    },
    [
      containerRef,
      scrollContainerRef,
      layoutRef,
      tasksRef,
      onCreateRef,
      frozenColsWidthRef,
      stickyHeaderHeightRef,
      rowHeightRef,
      startConnectGesture,
    ],
  );

  return {
    isConnecting: dragState.active,
    target: dragState.target,
    previewPath: dragState.previewPath,
    handleConnectStart,
  };
}
