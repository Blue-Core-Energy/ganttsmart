import type { GanttRowItem, ProjectRelationNode, Task } from '@/types';
import { compact } from './compact';
import { BAR_HEIGHT, ROW_HEIGHT } from './ganttLayout';

/** Horizontal run leaving a source bar */
export const EXIT_STUB = 10;

/** Horizontal run entering a target bar (fits 3px tip gap + 7px arrowhead + 2px stem overlap) */
export const ENTRY_STUB = 12;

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
const ARROW_CORNER_RADIUS = 6;

/** Offset step for staggering unrelated overlapping vertical tracks in px */
export const ARROW_STAGGER_STEP = 6;

/** Overlap needed (in px) before two runs count as colliding on the same track */
const MIN_TRACK_OVERLAP = 2;

export type ArrowExitSide = 'left' | 'right';
export type ArrowEntrySide = 'left' | 'right' | 'top' | 'bottom';

export interface ArrowEndpoints {
  /** Exit X coordinate on the source bar */
  fromX: number;
  /** Vertical center of the source bar */
  fromY: number;
  /** Entry X coordinate on the target bar (or entry X when `entrySide` is `'top'` | `'bottom'`) */
  toX: number;
  /** Vertical center of the target bar (or target top/bottom edge when `entrySide` is `'top'` | `'bottom'`) */
  toY: number;
  /** Edge of the source bar where the arrow exits (defaults to `'right'`). */
  fromSide?: ArrowExitSide;
  /** Edge of the target bar where the arrow enters (defaults to `'left'`). */
  entrySide?: ArrowEntrySide;
  /** Optional target bar left edge for vertical entry routing. */
  targetLeft?: number;
  /** Optional target bar right edge for vertical entry routing. */
  targetRight?: number;
  /** Optional target bar top edge for vertical entry routing. */
  targetTop?: number;
  /** Optional target bar bottom edge for vertical entry routing. */
  targetBottom?: number;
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
  /** Row-divider gutter lane vertical offset (`rowHeight / 2`). Defaults to ARROW_LANE_OFFSET. */
  laneOffset?: number;
  /** Active row height in px (used for gutter lane offset if `laneOffset` is omitted). */
  rowHeight?: number;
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
  /** True for issue bars that can be connected via drag-to-connect; false for project/initiative/summary bars. */
  connectable?: boolean;
}

export interface BarRectIndex {
  byRowKey: Map<string, BarRect>;
  byId: Map<string, BarRect[]>;
}

export interface DependencyArrowEdge extends ArrowEndpoints {
  sourceId: string;
  targetId: string;
  /** True when the dependency violates schedule dates (target starts on or before blocker due). */
  violated?: boolean;
  [key: string]: unknown;
}

export interface RoutedDependencyArrow extends DependencyArrowEdge {
  path: string;
  /** How far the arrow's vertical run was moved from its own default column (exit column for gutter arrows) */
  midXOffset: number;
  /** How far the arrow's lane was moved from its default row divider */
  laneYOffset: number;
  /** Edge of the target bar where the arrow enters (defaults to `'left'`) */
  entrySide?: ArrowEntrySide;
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
  /** Active row height in px for row-divider gutter lane offset (defaults to ROW_HEIGHT). */
  rowHeight?: number;
  /** Active bar height in px for gutter lane clearance bounds (defaults to BAR_HEIGHT). */
  barHeight?: number;
}

interface Point {
  x: number;
  y: number;
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Gap left between the bar's left edge and the arrowhead tip so `ring-2 ring-offset-1` (3px) never clips it. */
export const ARROWHEAD_TIP_GAP = 3;
const ARROWHEAD_LEN = 7;
const ARROWHEAD_HALF_H = 3.5;

function getLastPoint(prefix: string): { x: number | null; y: number | null } {
  let x: number | null = null;
  let y: number | null = null;
  for (const cmd of prefix.trim().split(/\s(?=[MHVLQA])/)) {
    const [op, ...args] = cmd.split(/\s+/);
    if (op === 'M' || op === 'L') {
      x = Number(args[0]);
      y = Number(args[1]);
    } else if (op === 'H') {
      x = Number(args[0]);
    } else if (op === 'V') {
      y = Number(args[0]);
    } else if (op === 'Q') {
      const nums = args.join(' ').replace(/,/g, ' ').trim().split(/\s+/).map(Number);
      x = nums[2] ?? null;
      y = nums[3] ?? null;
    } else if (op === 'A') {
      x = Number(args[5]);
      y = Number(args[6]);
    }
  }
  return { x, y };
}

/**
 * Trim the final entry segment so the stroke ends inside the explicit triangle arrowhead,
 * and build the arrowhead `<path>` triangle whose tip sits `ARROWHEAD_TIP_GAP` clear of `(toX, toY)`.
 */
export function buildArrowGeometry(
  path: string,
  toX: number,
  toY: number,
  entrySide: ArrowEntrySide = 'left',
): { stemPath: string; headPath: string } {
  const isV = entrySide === 'top' || entrySide === 'bottom';
  const sign = entrySide === 'bottom' || entrySide === 'right' ? 1 : -1;
  const tip = round((isV ? toY : toX) + sign * ARROWHEAD_TIP_GAP);
  const base = round(tip + sign * ARROWHEAD_LEN);
  const fixed = round(isV ? toX : toY);
  const headPath = isV
    ? `M ${round(fixed - ARROWHEAD_HALF_H)} ${base} L ${fixed} ${tip} L ${round(fixed + ARROWHEAD_HALF_H)} ${base} Z`
    : `M ${base} ${round(fixed - ARROWHEAD_HALF_H)} L ${tip} ${fixed} L ${base} ${round(fixed + ARROWHEAD_HALF_H)} Z`;

  const match = path.match(isV ? /^(.*\S)\s+V\s+(-?[\d.]+)$/ : /^(.*\S)\s+H\s+(-?[\d.]+)$/);
  const prefix = match?.[1];
  if (!prefix) {
    return { stemPath: path, headPath };
  }
  const prevPt = getLastPoint(prefix);
  const prev = isV ? prevPt.y : prevPt.x;
  const stemEnd = round(tip + sign * 4);
  if (prev !== null && (sign < 0 ? prev >= stemEnd - 0.1 : prev <= stemEnd + 0.1)) {
    return { stemPath: prefix, headPath };
  }
  return { stemPath: `${prefix} ${isV ? 'V' : 'H'} ${stemEnd}`, headPath };
}

/**
 * Trim the final horizontal entry segment of a milestone-assignment arrow so it terminates
 * cleanly at the edge of the open amber ring (`toX - 2.5`) without poking inside.
 */
export function buildMilestoneArrowStem(path: string, toX: number): string {
  const match = path.match(/^(.*\S)\s+H\s+(-?[\d.]+)$/);
  const prefix = match?.[1];
  if (!prefix) return path;
  const prevX = getLastPoint(prefix).x;
  const stemEndX = round(toX - 2.5);
  if (prevX !== null && stemEndX <= prevX + 0.1) {
    return prefix;
  }
  return `${prefix} H ${stemEndX}`;
}

export function formatArrowTooltip(arrow: {
  kind?: DependencyEdgeKind;
  sourceId: string;
  targetId: string;
  sourceLabel?: string;
  targetLabel?: string;
  fromAnchor?: string;
  toAnchor?: string;
  readOnly?: boolean;
  violated: boolean;
  conflictCount: number;
  crossProject: boolean;
  members: Array<{ sourceId: string; targetId: string }>;
}): string {
  if (arrow.kind === 'project') {
    const src = arrow.sourceLabel || arrow.sourceId;
    const dst = arrow.targetLabel || arrow.targetId;
    const fromAnchor = arrow.fromAnchor ?? 'end';
    const toAnchor = arrow.toAnchor ?? 'start';
    if (arrow.members.length > 1) {
      const conflictSuffix =
        arrow.conflictCount > 0
          ? ` (${arrow.conflictCount} ${arrow.conflictCount === 1 ? 'conflict' : 'conflicts'})`
          : '';
      return `${arrow.members.length} project dependencies${conflictSuffix}: ${src} (${fromAnchor}) → ${dst} (${toAnchor}) (read-only)`;
    }
    const conflictSuffix = arrow.violated ? ' (conflict)' : '';
    return `${src} (${fromAnchor}) → ${dst} (${toAnchor})${conflictSuffix} (read-only)`;
  }
  const members = arrow.members.length > 0 ? arrow.members : [{ sourceId: arrow.sourceId, targetId: arrow.targetId }];
  const crossSuffix = arrow.crossProject ? ' · Cross-project' : '';
  if (members.length > 1) {
    const conflictSuffix =
      arrow.conflictCount > 0
        ? ` (${arrow.conflictCount} ${arrow.conflictCount === 1 ? 'conflict' : 'conflicts'})`
        : '';
    return `${members.length} dependencies${conflictSuffix}${crossSuffix}: ${arrow.sourceId} → ${arrow.targetId}`;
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

export function stripMilestoneAnchorSuffix(id: string): string {
  const idx = id.indexOf('::ms:');
  return idx === -1 ? id : id.slice(0, idx);
}

function sharedRowKeyPrefixDepth(a: string, b: string): number {
  const pa = stripMilestoneAnchorSuffix(a).split('/');
  const pb = stripMilestoneAnchorSuffix(b).split('/');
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

function pushSegment(parts: string[], fromX: number, fromY: number, toX: number, toY: number): void {
  if (Math.abs(fromY - toY) < 0.05) {
    parts.push(`H ${round(toX)}`);
  } else if (Math.abs(fromX - toX) < 0.05) {
    parts.push(`V ${round(toY)}`);
  } else {
    parts.push(`L ${round(toX)} ${round(toY)}`);
  }
}

/**
 * Build an SVG path with rounded 90-degree elbows between an orthogonal sequence of points.
 * Corner radii are clamped dynamically so adjacent corners on short segments never
 * collide, invert, or overshoot.
 */
function buildRoundedPath(points: Point[], maxRadius = ARROW_CORNER_RADIUS): string {
  const p0 = points[0];
  if (!p0) return '';
  if (points.length === 1) return `M ${round(p0.x)} ${round(p0.y)}`;

  const simplified = simplifyWaypoints(points);

  const s0 = simplified[0];
  const s1 = simplified[1];
  if (!s0 || !s1) {
    return `M ${round(p0.x)} ${round(p0.y)}`;
  }
  if (simplified.length === 2) {
    const parts = [`M ${round(s0.x)} ${round(s0.y)}`];
    pushSegment(parts, s0.x, s0.y, s1.x, s1.y);
    return parts.join(' ');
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

  const parts: string[] = [`M ${round(s0.x)} ${round(s0.y)}`];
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
        pushSegment(parts, curX, curY, startX, startY);
      }

      parts.push(`Q ${round(vertex.x)} ${round(vertex.y)}, ${round(endX)} ${round(endY)}`);
      curX = endX;
      curY = endY;
    } else {
      pushSegment(parts, curX, curY, vertex.x, vertex.y);
      curX = vertex.x;
      curY = vertex.y;
    }
  }

  const dest = simplified[n - 1];
  if (dest && (Math.abs(curX - dest.x) > 0.05 || Math.abs(curY - dest.y) > 0.05)) {
    pushSegment(parts, curX, curY, dest.x, dest.y);
  }

  return parts.join(' ');
}

function defaultTurnX({ fromX, fromSide = 'right' }: { fromX: number; fromSide?: ArrowExitSide }): number {
  return fromX + (fromSide === 'left' ? -1 : 1) * EXIT_STUB;
}

/** -1 when a gutter arrow's lane runs above its source bar, +1 when below */
function laneDirection({ fromY, toY }: { fromY: number; toY: number }): 1 | -1 {
  return toY < fromY ? -1 : 1;
}

/**
 * Orthogonal waypoints of a dependency connector between two task/project bars:
 * - `entrySide === 'top' | 'bottom'`:
 *   - 1-bend L-shape when `entryX >= fromX + 4` and no `exitX`/`laneY` override
 *   - 3-bend gutter-to-vertical step otherwise
 * - Horizontal (`fromSide: 'left' | 'right'`, `entrySide: 'left' | 'right'`):
 *   - Opposite-facing sides with gap >= 22 (`right->left` `toX - fromX >= 22`, `left->right` `fromX - toX >= 22`):
 *     direct 3-segment Z-shape
 *   - Tight/overlapping/same-side pairs: gutter route via row-divider lane
 *
 * Explicit `turnX` / `exitX` / `entryX` / `laneY` options (assigned by `routeDependencyArrows`)
 * are used as given, clamped to `minX` when provided.
 */
function arrowWaypoints(
  { fromX, fromY, toX, toY, fromSide = 'right', entrySide = 'left' }: ArrowEndpoints,
  options?: ArrowPathOptions,
): Point[] {
  const minColX = options?.minX ?? -Infinity;
  const isV = entrySide === 'top' || entrySide === 'bottom';
  const exitSign = fromSide === 'left' ? -1 : 1;
  const entrySign = entrySide === 'right' ? 1 : -1;
  const entryX = Math.max(minColX, options?.entryX ?? (isV ? toX : toX + entrySign * ENTRY_STUB));

  if (isV) {
    if (
      options?.exitX === undefined &&
      options?.laneY === undefined &&
      entryX >= fromX + (options?.entryX !== undefined ? 2 : 4)
    ) {
      return [
        { x: fromX, y: fromY },
        { x: entryX, y: fromY },
        { x: entryX, y: toY },
      ];
    }
  } else {
    const directGap =
      fromSide === 'right' && entrySide === 'left'
        ? toX - fromX
        : fromSide === 'left' && entrySide === 'right'
          ? fromX - toX
          : -Infinity;
    if (
      directGap >= ARROW_DIRECT_MIN_GAP ||
      (options?.turnX !== undefined && options.exitX === undefined && options.laneY === undefined)
    ) {
      const turnX = Math.max(minColX, options?.turnX ?? defaultTurnX({ fromX, fromSide }));
      return [
        { x: fromX, y: fromY },
        { x: turnX, y: fromY },
        { x: turnX, y: toY },
        { x: toX, y: toY },
      ];
    }
  }

  const laneOffset =
    options?.laneOffset ?? (options?.rowHeight !== undefined ? options.rowHeight / 2 : ARROW_LANE_OFFSET);
  const laneY = options?.laneY ?? fromY + laneDirection({ fromY, toY }) * laneOffset;
  const exitX = Math.max(minColX, options?.exitX ?? fromX + exitSign * EXIT_STUB);

  const pts: Point[] = [
    { x: fromX, y: fromY },
    { x: exitX, y: fromY },
    { x: exitX, y: laneY },
    { x: entryX, y: laneY },
  ];
  if (!isV) {
    pts.push({ x: entryX, y: toY });
  }
  pts.push({ x: toX, y: toY });
  return pts;
}

function buildVerticalSBendPath(fromX: number, fromY: number, entryX: number, edgeY: number): string {
  const down = fromY < edgeY;
  const exitX = round(fromX + 6);
  const approachY = round(edgeY + (down ? -8 : 8));
  const midY = round((fromY + approachY) / 2);
  const midX = round((exitX + entryX) / 2);
  return `M ${round(fromX)} ${round(fromY)} Q ${exitX} ${round(fromY)}, ${midX} ${midY} Q ${round(entryX)} ${round(midY + (down ? 4 : -4))}, ${round(entryX)} ${approachY} V ${round(edgeY)}`;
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
  /** Arrow index when this column represents a vertical target-edge entry */
  verticalArrowIndex?: number;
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
  (a.sourceId !== '' && a.sourceId === b.sourceId) || (a.targetId !== '' && a.targetId === b.targetId);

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

/** Map 0-based gutter track index to a centered offset around the row divider `±rowHeight/2`. */
function trackIndexToOffset(track: number, laneMaxSteps = ARROW_LANE_MAX_STEPS): number {
  const maxTracks = Math.max(1, 1 + 2 * laneMaxSteps);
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
  const rowHeight = options?.rowHeight ?? ROW_HEIGHT;
  const barHeight = options?.barHeight ?? BAR_HEIGHT;
  const laneOffset = rowHeight / 2;
  const laneMaxDeviation = Math.max(0, rowHeight / 2 - barHeight / 2 - 2);
  const laneMaxSteps = Math.floor(laneMaxDeviation / ARROW_LANE_STAGGER_STEP);

  let obstacleTree: ObstacleNode | null = null;
  if (obstacles.length > 0) {
    const validObs = obstacles.filter((o) => o.right > o.left && o.bottom > o.top);
    if (validObs.length > 0) {
      validObs.sort((a, b) => a.left - b.left || a.top - b.top);
      obstacleTree = buildObstacleTree(validObs, 0, validObs.length - 1);
    }
  }

  type RouteSpec =
    | { kind: 'forward' | 'gutter' }
    | {
        kind: 'v-direct' | 'v-gutter';
        side: 'top' | 'bottom';
        edgeY: number;
        baseX: number;
        minX: number;
        maxX: number;
        sBend?: boolean;
      };

  const hitBuf: ObstacleRect[] = [];
  const spanObs = (x: number, y1: number, y2: number, spans: VerticalSpan[], cap: number, out?: ObstacleRect[]) => {
    if (!obstacleTree) return 0;
    const buf = out ?? hitBuf;
    buf.length = 0;
    return collectObstacleHits(obstacleTree, x, y1, y2, spans, buf, cap);
  };

  const leftGutterHits = (arrow: T, includeExit: boolean): number => {
    const estLaneY = arrow.fromY + laneDirection(arrow) * laneOffset;
    const tLeft = arrow.targetLeft ?? arrow.toX;
    const s = (x: number, ya: number, yb: number) => {
      const y1 = Math.min(ya, yb);
      const y2 = Math.max(ya, yb);
      return spanObs(x, y1, y2, [{ y1, y2, sourceId: arrow.sourceId, targetId: arrow.targetId }], 64);
    };
    const entryHits = s(Math.max(globalMinX, tLeft - ENTRY_STUB), estLaneY, arrow.toY);
    return includeExit
      ? entryHits + s(Math.max(globalMinX, arrow.fromX + EXIT_STUB), arrow.fromY, estLaneY)
      : entryHits;
  };

  const classifyArrow = (arrow: T, idx: number, demotedToLeft: ReadonlySet<number>): RouteSpec => {
    const nonViolated = !arrow.violated;
    const fromSide: ArrowExitSide = arrow.fromSide ?? 'right';
    const toSide: ArrowEntrySide = arrow.entrySide ?? 'left';

    let isForward = false;
    if (fromSide === 'right' && toSide === 'left') {
      const dx = arrow.toX - arrow.fromX;
      const canCompactForward = nonViolated && dx >= ENTRY_STUB;
      isForward = dx >= ARROW_DIRECT_MIN_GAP || canCompactForward;
    } else if (fromSide === 'left' && toSide === 'right') {
      const dx = arrow.fromX - arrow.toX;
      isForward = dx >= ARROW_DIRECT_MIN_GAP;
    }

    const fallback: RouteSpec = { kind: isForward ? 'forward' : 'gutter' };
    if (demotedToLeft.has(idx) || fromSide === 'left' || arrow.entrySide === 'left' || arrow.entrySide === 'right') {
      return fallback;
    }

    const dx = arrow.toX - arrow.fromX;

    const tLeft = arrow.targetLeft ?? arrow.toX;
    const tRight = arrow.targetRight;
    const explicit = arrow.entrySide !== undefined;
    if (!explicit) {
      if (
        tRight === undefined ||
        arrow.targetTop === undefined ||
        arrow.targetBottom === undefined ||
        tLeft - arrow.fromX >= ARROW_DIRECT_MIN_GAP ||
        tRight - tLeft < 16 ||
        Math.abs(arrow.toY - arrow.fromY) < rowHeight * 0.5
      ) {
        return fallback;
      }
    }

    const vMinX = tRight !== undefined ? Math.max(globalMinX, tLeft + 8) : Math.max(globalMinX, arrow.toX);
    const relaxRightInset =
      (arrow.violated === false || (nonViolated && dx >= 0)) && tRight !== undefined && tRight - tLeft >= 20 ? 6 : 8;
    const vMaxX = tRight !== undefined ? (explicit ? Math.max(vMinX, tRight - 8) : tRight - relaxRightInset) : vMinX;
    if (vMinX > vMaxX) return fallback;

    const side: 'top' | 'bottom' = arrow.entrySide ?? (arrow.fromY < arrow.toY ? 'top' : 'bottom');
    const edgeY = (side === 'top' ? arrow.targetTop : arrow.targetBottom) ?? arrow.toY;
    const minClear = ARROWHEAD_TIP_GAP + ARROWHEAD_LEN;
    if (!explicit && (side === 'top' ? edgeY - arrow.fromY : arrow.fromY - edgeY) <= minClear) return fallback;

    const targetX = explicit ? arrow.toX : arrow.fromX + EXIT_STUB;
    const minForwardStep = nonViolated ? 2 : 4;
    if (vMaxX >= arrow.fromX + minForwardStep && (!explicit || targetX >= arrow.fromX + minForwardStep)) {
      const minX = Math.max(vMinX, arrow.fromX + minForwardStep);
      return { kind: 'v-direct', side, edgeY, baseX: Math.max(minX, Math.min(vMaxX, targetX)), minX, maxX: vMaxX };
    }

    // Coarse-zoom non-violated narrow bars (e.g. 1d->1d inflated by MIN_BAR_VISUAL_WIDTH):
    // enter target's top/bottom inside [vMinX, vMaxX] via a smooth S-bend instead of looping behind targetLeft.
    if (
      !explicit &&
      arrow.violated === false &&
      tRight !== undefined &&
      arrow.fromX - tRight <= 6 &&
      Math.abs(edgeY - arrow.fromY) >= 16
    ) {
      return {
        kind: 'v-direct',
        side,
        edgeY,
        baseX: vMaxX,
        minX: vMinX,
        maxX: vMaxX,
        sBend: true,
      };
    }

    if (!explicit) {
      const estLaneY = arrow.fromY + (side === 'top' ? 1 : -1) * laneOffset;
      if (
        arrow.fromX - (tRight ?? 0) > ARROW_DIRECT_MIN_GAP ||
        (side === 'top' ? edgeY - estLaneY : estLaneY - edgeY) < minClear + 2
      ) {
        return fallback;
      }
    }
    return {
      kind: 'v-gutter',
      side,
      edgeY,
      baseX: Math.max(vMinX, Math.min(vMaxX, targetX)),
      minX: vMinX,
      maxX: vMaxX,
    };
  };

  const demotedToLeft = new Set<number>();

  for (let attempt = 0; attempt < 3; attempt++) {
    const specs = arrows.map((arrow, idx) => classifyArrow(arrow, idx, demotedToLeft));
    const columns = new Map<string, Column>();
    const addVerticalCol = (
      idx: number,
      arrow: T,
      spec: Extract<RouteSpec, { kind: 'v-direct' | 'v-gutter' }>,
      startY: number,
    ) => {
      const y1 = Math.min(startY, spec.edgeY);
      const y2 = Math.max(startY, spec.edgeY);
      columns.set(`ventry|${idx}`, {
        baseX: spec.baseX,
        minX: spec.minX,
        maxX: spec.maxX,
        firstSign: spec.baseX >= spec.maxX - 0.1 ? -1 : 1,
        maxSteps: Math.min(12, Math.max(4, Math.ceil((spec.maxX - spec.minX) / staggerStep))),
        allowTargetCorridor: false,
        y1,
        y2,
        sourceId: arrow.sourceId,
        // Clear targetId on the track column so multiple vertical entries into the same target stagger instead of sharing one X
        targetId: '',
        verticalArrowIndex: idx,
        spans: [{ y1, y2, sourceId: arrow.sourceId, targetId: arrow.targetId }],
      });
    };

    const forwardByTarget = new Map<string, T[]>();
    const gutterIndices: number[] = [];
    for (let idx = 0; idx < arrows.length; idx++) {
      const arrow = arrows[idx];
      const spec = specs[idx];
      if (!arrow || !spec) continue;
      if (spec.kind === 'forward') {
        const toSide: ArrowEntrySide = arrow.entrySide ?? 'left';
        const targetKey = `${arrow.targetId}|${toSide}`;
        const list = forwardByTarget.get(targetKey);
        if (list) list.push(arrow);
        else forwardByTarget.set(targetKey, [arrow]);
      } else {
        if (spec.kind === 'v-direct') addVerticalCol(idx, arrow, spec, arrow.fromY);
        if (spec.kind === 'gutter' || spec.kind === 'v-gutter') gutterIndices.push(idx);
      }
    }

    // Forward arrows converging on a target with >= 2 incoming arrows share a target trunk when feasible
    const targetTrunks = new Map<string, T[]>();
    const forwardBySource = new Map<string, T[]>();
    for (const [targetKey, group] of forwardByTarget) {
      const first = group[0];
      const toSide: ArrowEntrySide = first?.entrySide ?? 'left';
      if (group.length >= 2) {
        if (toSide === 'right') {
          const maxToX = Math.max(...group.map((a) => a.toX));
          const baseX = Math.max(globalMinX, maxToX + ENTRY_STUB);
          const minX = Math.max(globalMinX, ...group.map((a) => a.toX + ENTRY_STUB));
          const maxX = Math.min(...group.map((a) => a.fromX - EXIT_STUB));
          if (baseX >= minX && baseX <= maxX) {
            targetTrunks.set(targetKey, group);
            continue;
          }
        } else {
          const minToX = Math.min(...group.map((a) => a.toX));
          const baseX = Math.max(globalMinX, minToX - ENTRY_STUB);
          const minX = Math.max(globalMinX, ...group.map((a) => a.fromX + EXIT_STUB));
          const maxX = Math.max(globalMinX, Math.min(...group.map((a) => a.toX - ENTRY_STUB)));
          if (baseX >= minX && baseX <= maxX) {
            targetTrunks.set(targetKey, group);
            continue;
          }
        }
      }
      for (const arrow of group) {
        const fromSide: ArrowExitSide = arrow.fromSide ?? 'right';
        const sourceKey = `${arrow.sourceId}|${fromSide}`;
        const list = forwardBySource.get(sourceKey);
        if (list) list.push(arrow);
        else forwardBySource.set(sourceKey, [arrow]);
      }
    }

    // 1. O(n log n) left-edge interval coloring for row-divider gutter lanes
    const laneKey = (a: T) => `${a.sourceId}|${a.fromSide ?? 'right'}|${laneDirection(a)}`;
    const gutterUnits = new Map<string, GutterUnit>();
    for (const idx of gutterIndices) {
      const arrow = arrows[idx];
      const spec = specs[idx];
      if (!arrow || !spec) continue;
      const fromSide: ArrowExitSide = arrow.fromSide ?? 'right';
      const toSide: ArrowEntrySide = arrow.entrySide ?? 'left';
      const exitSign = fromSide === 'left' ? -1 : 1;
      const entrySign = toSide === 'right' ? 1 : -1;
      const key = laneKey(arrow);
      const direction = laneDirection(arrow);
      const baseY = arrow.fromY + direction * laneOffset;
      const exitX = Math.max(globalMinX, arrow.fromX + exitSign * EXIT_STUB);
      const entryX = spec.kind === 'v-gutter' ? spec.baseX : Math.max(globalMinX, arrow.toX + entrySign * ENTRY_STUB);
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
        laneY.set(unit.key, dividerY + trackIndexToOffset(track, laneMaxSteps));
      }
    }

    // 2. Build vertical columns (forward turns, gutter exits, gutter entries, vertical entries)
    const makeSpanBounds = (spans: VerticalSpan[]) => {
      let y1 = Infinity;
      let y2 = -Infinity;
      for (const s of spans) {
        if (s.y1 < y1) y1 = s.y1;
        if (s.y2 > y2) y2 = s.y2;
      }
      return { y1, y2 };
    };

    const pushGroupCol = (
      key: string,
      group: T[],
      baseX: number,
      minX: number,
      maxX: number,
      firstSign: 1 | -1,
      sourceId: string,
      targetId: string,
    ) => {
      const spans = group.map((a) => ({
        y1: Math.min(a.fromY, a.toY),
        y2: Math.max(a.fromY, a.toY),
        sourceId: a.sourceId,
        targetId: a.targetId,
      }));
      const { y1, y2 } = makeSpanBounds(spans);
      columns.set(key, {
        baseX,
        minX,
        maxX,
        firstSign,
        maxSteps: 5,
        allowTargetCorridor: firstSign === 1 && maxX > baseX + 1,
        y1,
        y2,
        sourceId,
        targetId,
        spans,
      });
    };

    for (const [targetKey, group] of targetTrunks) {
      const first = group[0];
      if (!first) continue;
      const isRightEntry = first.entrySide === 'right';
      const minX = isRightEntry
        ? Math.max(globalMinX, ...group.map((a) => a.toX + ENTRY_STUB))
        : Math.max(
            globalMinX,
            Math.min(...group.map((a) => a.toX)) - ENTRY_STUB - 5 * staggerStep,
            ...group.map((a) => a.fromX + 4),
          );
      const maxX = Math.max(
        minX,
        Math.min(...group.map((a) => (isRightEntry ? a.fromX - EXIT_STUB : a.toX - ENTRY_STUB))),
      );
      const baseX = Math.max(
        globalMinX,
        isRightEntry
          ? Math.max(...group.map((a) => a.toX)) + ENTRY_STUB
          : Math.min(...group.map((a) => a.toX)) - ENTRY_STUB,
      );
      pushGroupCol(
        `forward-target|${targetKey}`,
        group,
        Math.max(minX, Math.min(maxX, baseX)),
        minX,
        maxX,
        isRightEntry ? 1 : -1,
        first.sourceId,
        first.targetId,
      );
    }

    for (const [sourceKey, group] of forwardBySource) {
      const first = group[0];
      if (!first) continue;
      const isLeftExit = first.fromSide === 'left';
      const exitSign = isLeftExit ? -1 : 1;
      const minX = isLeftExit
        ? Math.max(globalMinX, Math.max(...group.map((a) => a.toX)) + ENTRY_STUB)
        : Math.max(
            globalMinX,
            (() => {
              const minToX = Math.min(...group.map((a) => a.toX));
              const maxFromX = Math.max(...group.map((a) => a.fromX));
              return minToX - ENTRY_STUB >= maxFromX + EXIT_STUB ? maxFromX + EXIT_STUB : maxFromX + 2;
            })(),
          );
      const maxX = Math.max(
        minX,
        isLeftExit
          ? (() => {
              const maxToX = Math.max(...group.map((a) => a.toX));
              const minFromX = Math.min(...group.map((a) => a.fromX));
              return maxToX + ENTRY_STUB <= minFromX - EXIT_STUB ? minFromX - EXIT_STUB : minFromX - 2;
            })()
          : Math.min(...group.map((a) => a.toX)) - ENTRY_STUB,
      );
      const baseX = Math.max(minX, Math.min(maxX, first.fromX + exitSign * EXIT_STUB));
      pushGroupCol(
        `forward|${sourceKey}`,
        group,
        baseX,
        minX,
        maxX,
        exitSign,
        first.sourceId,
        group.length === 1 ? first.targetId : '',
      );
    }

    const bucketMap = new Map<
      string,
      { baseX: number; minX: number; maxX: number; isEntry: boolean; firstSign: 1 | -1; spans: VerticalSpan[] }
    >();

    for (const idx of gutterIndices) {
      const arrow = arrows[idx];
      const spec = specs[idx];
      if (!arrow || !spec) continue;
      const lY = laneY.get(laneKey(arrow)) ?? arrow.fromY + laneDirection(arrow) * laneOffset;
      const fromSide: ArrowExitSide = arrow.fromSide ?? 'right';
      const toSide: ArrowEntrySide = arrow.entrySide ?? 'left';

      const addBucketSpan = (
        key: string,
        isEntry: boolean,
        firstSign: 1 | -1,
        baseX: number,
        minX: number,
        maxX: number,
        ya: number,
        yb: number,
      ) => {
        let b = bucketMap.get(key);
        if (!b) {
          b = { baseX, minX, maxX, isEntry, firstSign, spans: [] };
          bucketMap.set(key, b);
        }
        b.spans.push({
          y1: Math.min(ya, yb),
          y2: Math.max(ya, yb),
          sourceId: arrow.sourceId,
          targetId: arrow.targetId,
        });
      };

      const exitSign: 1 | -1 = fromSide === 'left' ? -1 : 1;
      const exitBase = Math.max(globalMinX, arrow.fromX + exitSign * EXIT_STUB);
      const exitBound = Math.max(globalMinX, arrow.fromX + exitSign * 4);
      const exitAlt = Math.max(globalMinX, exitBase + exitSign * 4 * staggerStep);
      const exitMinX = Math.min(exitBound, exitAlt);
      const exitMaxX = Math.max(exitBound, exitAlt);
      addBucketSpan(
        `exit|${arrow.sourceId}|${fromSide}`,
        false,
        exitSign,
        Math.max(exitMinX, Math.min(exitMaxX, exitBase)),
        exitMinX,
        exitMaxX,
        arrow.fromY,
        lY,
      );

      if (spec.kind === 'gutter') {
        const entrySign: 1 | -1 = toSide === 'right' ? 1 : -1;
        const entryBase = Math.max(globalMinX, arrow.toX + entrySign * ENTRY_STUB);
        const entryAlt = Math.max(globalMinX, entryBase + entrySign * 5 * staggerStep);
        addBucketSpan(
          `entry|${arrow.targetId}|${toSide}`,
          true,
          entrySign,
          entryBase,
          Math.min(entryBase, entryAlt),
          Math.max(entryBase, entryAlt),
          lY,
          arrow.toY,
        );
      } else if (spec.kind === 'v-gutter') {
        addVerticalCol(idx, arrow, spec, lY);
      }
    }

    for (const [key, bucket] of bucketMap) {
      const firstSpan = bucket.spans[0];
      if (!firstSpan) continue;
      const { y1, y2 } = makeSpanBounds(bucket.spans);
      const single = bucket.spans.length === 1;
      columns.set(key, {
        baseX: bucket.baseX,
        minX: bucket.minX,
        maxX: bucket.maxX,
        firstSign: bucket.firstSign,
        maxSteps: bucket.isEntry ? 5 : 4,
        allowTargetCorridor: false,
        y1,
        y2,
        sourceId: !bucket.isEntry || single ? firstSpan.sourceId : '',
        targetId: bucket.isEntry || single ? firstSpan.targetId : '',
        spans: bucket.spans,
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
    const newlyDemoted = new Set<number>();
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

    const countObstacles = (x: number, col: Column, cap: number, hitsOut?: ObstacleRect[]): number =>
      spanObs(x, col.y1, col.y2, col.spans, cap, hitsOut);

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

      let chosen = col.baseX;
      let trackFree = true;
      let bestHits = 0;

      if (!obstacleTree) {
        trackFree = !collidesTrack(col.baseX, col);
        if (!trackFree) {
          for (let step = 1; step <= col.maxSteps && !trackFree; step++) {
            for (const sign of [col.firstSign, -col.firstSign]) {
              const cand = Math.max(col.minX, Math.min(col.maxX, col.baseX + sign * step * staggerStep));
              if (tried.has(cand)) continue;
              tried.add(cand);
              if (!collidesTrack(cand, col)) {
                chosen = cand;
                trackFree = true;
                break;
              }
            }
          }
          if (!trackFree && col.maxX - col.minX < 2 * staggerStep) {
            const span = Math.ceil(col.maxX - col.minX);
            for (let delta = 1; delta <= span && !trackFree; delta++) {
              for (const cand of [col.baseX + delta, col.baseX - delta]) {
                if (cand >= col.minX && cand <= col.maxX && !tried.has(cand)) {
                  tried.add(cand);
                  if (!collidesTrack(cand, col)) {
                    chosen = cand;
                    trackFree = true;
                    break;
                  }
                }
              }
            }
          }
        }
      } else {
        if (col.allowTargetCorridor) {
          addCand(col.maxX);
          addCand(col.maxX - staggerStep);
        }
        for (let step = 1; step <= col.maxSteps; step++) {
          for (const sign of [col.firstSign, -col.firstSign]) {
            addCand(col.baseX + sign * step * staggerStep);
          }
        }
        countObstacles(col.baseX, col, 8, hitBuf);
        for (const obs of hitBuf) {
          addCand(obs.left - 4);
          addCand(obs.right + 4);
        }

        const pickLowest = (skipTrack: boolean) => {
          bestHits = Infinity;
          for (const cand of candidates) {
            if (!skipTrack && collidesTrack(cand, col)) continue;
            const hits = countObstacles(cand, col, bestHits);
            if (hits < bestHits) {
              bestHits = hits;
              chosen = cand;
              if (hits === 0) break;
            }
          }
        };

        pickLowest(false);
        if (bestHits === Infinity) {
          trackFree = false;
          pickLowest(true);
        }
      }

      if (col.verticalArrowIndex !== undefined && attempt < 2) {
        const vArrow = arrows[col.verticalArrowIndex];
        const vSpec = specs[col.verticalArrowIndex];
        const keepForwardVertical =
          vArrow &&
          !vArrow.violated &&
          (vArrow.toX >= vArrow.fromX || vArrow.violated === false) &&
          vArrow.toX - vArrow.fromX < ENTRY_STUB &&
          trackFree;
        if (
          !trackFree ||
          (!keepForwardVertical &&
            bestHits > 0 &&
            vArrow &&
            leftGutterHits(vArrow, vSpec?.kind === 'v-direct') < bestHits)
        ) {
          newlyDemoted.add(col.verticalArrowIndex);
          continue;
        }
      }

      columnX.set(key, chosen);
      columnHasCrossing.set(key, bestHits > 0);

      const b = bucketOf(chosen);
      const priority = (++nodeSeq * 2654435761) >>> 0;
      const placedSpan: PlacedSpan = {
        x: chosen,
        y1: col.y1,
        y2: col.y2,
        sourceId: col.sourceId,
        targetId: col.targetId,
      };
      xBuckets.set(b, insertSpanNode(xBuckets.get(b) ?? null, placedSpan, priority));
    }

    if (newlyDemoted.size > 0 && attempt < 2) {
      for (const idx of newlyDemoted) demotedToLeft.add(idx);
      continue;
    }

    // 4. Build final SVG paths
    return arrows.map((arrow, idx) => {
      const spec = specs[idx] ?? { kind: 'gutter' as const };
      const fromSide: ArrowExitSide = arrow.fromSide ?? 'right';
      const exitSign = fromSide === 'left' ? -1 : 1;
      let midXOffset = 0;
      let laneYOffset = 0;
      let hasObstacleCrossing = false;
      let entrySide: ArrowEntrySide = arrow.entrySide ?? 'left';
      const entrySign = entrySide === 'right' ? 1 : -1;
      let toX = arrow.toX;
      let toY = arrow.toY;
      let pathOptions: ArrowPathOptions;

      if (spec.kind === 'forward') {
        const targetKey = `forward-target|${arrow.targetId}|${entrySide}`;
        const sourceKey = `forward|${arrow.sourceId}|${fromSide}`;
        const colKey = columnX.has(targetKey) ? targetKey : sourceKey;
        const turnX = columnX.get(colKey) ?? Math.max(globalMinX, defaultTurnX(arrow));
        midXOffset = turnX - defaultTurnX(arrow);
        hasObstacleCrossing = columnHasCrossing.get(colKey) ?? false;
        pathOptions = { cornerRadius, minX: globalMinX, turnX };
      } else if (spec.kind === 'v-direct') {
        const colKey = `ventry|${idx}`;
        const entryX = columnX.get(colKey) ?? spec.baseX;
        entrySide = spec.side;
        toX = entryX;
        toY = spec.edgeY;
        midXOffset = entryX - (arrow.fromX + exitSign * EXIT_STUB);
        hasObstacleCrossing = columnHasCrossing.get(colKey) ?? false;
        pathOptions = { cornerRadius, minX: globalMinX, entryX };
      } else {
        const isV = spec.kind === 'v-gutter';
        const key = laneKey(arrow);
        const unit = gutterUnits.get(key);
        const baseY = unit?.baseY ?? arrow.fromY + laneDirection(arrow) * laneOffset;
        const y = laneY.get(key) ?? baseY;
        const exitKey = `exit|${arrow.sourceId}|${fromSide}`;
        const entryKey = isV ? `ventry|${idx}` : `entry|${arrow.targetId}|${entrySide}`;
        const exitX = columnX.get(exitKey) ?? Math.max(globalMinX, arrow.fromX + exitSign * EXIT_STUB);
        const entryX =
          columnX.get(entryKey) ?? (isV ? spec.baseX : Math.max(globalMinX, arrow.toX + entrySign * ENTRY_STUB));
        if (isV) {
          entrySide = spec.side;
          toX = entryX;
          toY = spec.edgeY;
        }
        laneYOffset = y - baseY;
        midXOffset = exitX - (arrow.fromX + exitSign * EXIT_STUB);
        hasObstacleCrossing = (columnHasCrossing.get(exitKey) ?? false) || (columnHasCrossing.get(entryKey) ?? false);
        pathOptions = { cornerRadius, minX: globalMinX, exitX, entryX, laneY: y, laneOffset };
      }

      const base = { ...arrow, toX, toY, entrySide };
      const path =
        spec.kind === 'v-direct' && spec.sBend
          ? buildVerticalSBendPath(arrow.fromX, arrow.fromY, toX, toY)
          : buildArrowPath(base, pathOptions);
      return {
        ...base,
        path,
        midXOffset,
        laneYOffset,
        ...(hasObstacleCrossing ? { hasObstacleCrossing: true } : {}),
      };
    });
  }

  return [];
}

export type DependencyEdgeKind = 'issue' | 'project' | 'milestone';

export interface DependencyEdge {
  /** Discriminant distinguishing issue blocking, project links, and milestone assignments (defaults to `'issue'`). */
  kind?: DependencyEdgeKind;
  /** Id of the task/bar whose bar the arrow leaves — a collapsed ancestor when the real source is hidden */
  sourceId: string;
  /** Id of the task/bar whose bar the arrow enters — a collapsed ancestor when the real target is hidden */
  targetId: string;
  /** Exit edge on the source bar (defaults to `'right'`). */
  fromSide?: ArrowExitSide;
  /** Entry edge on the target bar (defaults to `'left'`). */
  toSide?: ArrowEntrySide;
  /** Anchor label for the source endpoint (`'start' | 'end' | 'milestone'`). */
  fromAnchor?: string;
  /** Anchor label for the target endpoint (`'start' | 'end' | 'milestone'`). */
  toAnchor?: string;
  /** The underlying dependencies this arrow stands for (more than one when several roll up together) */
  members: Array<{ sourceId: string; targetId: string; violated?: boolean }>;
  /** True when any member involves a cross-project task or project-level relation */
  crossProject: boolean;
  /** Human-readable label for the visible source endpoint (used on project/initiative edges) */
  sourceLabel?: string;
  /** Human-readable label for the visible target endpoint (used on project/initiative edges) */
  targetLabel?: string;
  /** True when the dependency is read-only in GanttSmart (e.g. project relations) */
  readOnly?: boolean;
}

/**
 * Emit subtle non-deletable assignment edges from every visible scheduled issue bar (`t.milestoneId`)
 * to its expanded milestone sub-row diamond (`ms:<milestoneId>`).
 */
export function resolveMilestoneDependencyEdges(
  rows: readonly Pick<GanttRowItem, 'kind' | 'id' | 'due' | 'isUnscheduled' | 'milestoneId'>[],
): DependencyEdge[] {
  const edges: DependencyEdge[] = [];
  for (const r of rows) {
    if (r.kind !== 'issue' || !r.due || r.isUnscheduled || !r.milestoneId) continue;
    const targetId = `ms:${r.milestoneId}`;
    edges.push({
      kind: 'milestone',
      sourceId: r.id,
      targetId,
      members: [{ sourceId: r.id, targetId }],
      crossProject: false,
    });
  }
  return edges;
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

    const kind: DependencyEdgeKind = 'issue';
    const key = `${kind}:${sourceId}->${targetId}`;
    let edge = edges.get(key);
    if (!edge) {
      edge = { kind, sourceId, targetId, members: [], crossProject: false };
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

export interface ResolveProjectDependencyEdgesOptions {
  projectRelations: readonly ProjectRelationNode[];
  bars: readonly BarRect[];
  /** Positioned inline project milestone diamond anchors emitted by `buildChartLayout`. */
  milestoneAnchors?: readonly BarRect[];
  projectHiddenInto?: ReadonlyMap<string, string>;
  rowLabels?: ReadonlyMap<string, string>;
  projectsById?: ReadonlyMap<
    string,
    { name: string; milestones?: ReadonlyArray<{ id: string; name?: string | undefined }> | undefined }
  >;
  initiativesById?: ReadonlyMap<string, { name: string }>;
  /** Optional set of violated `ProjectRelationNode.id` values for per-anchor violation flagging. */
  violatedRelationIds?: ReadonlySet<string>;
  /** How to resolve shared projects appearing under multiple expanded initiatives (defaults to `'nearest'`). */
  fanOutMode?: 'nearest' | 'all';
}

function projectIdFromBarRowKey(rowKey: string): string | null {
  const baseKey = stripMilestoneAnchorSuffix(rowKey);
  const lastSlash = baseKey.lastIndexOf('/');
  const lastSeg = lastSlash === -1 ? baseKey : baseKey.slice(lastSlash + 1);
  return lastSeg.startsWith('proj:') ? lastSeg.slice(5) : null;
}

function initiativeIdFromBarRowKey(rowKey: string): string | null {
  const baseKey = stripMilestoneAnchorSuffix(rowKey);
  const lastSlash = baseKey.lastIndexOf('/');
  const lastSeg = lastSlash === -1 ? baseKey : baseKey.slice(lastSlash + 1);
  return lastSeg.startsWith('init:') ? lastSeg.slice(5) : null;
}

/**
 * Resolve read-only date- and milestone-anchored (`start` / `end` / `milestone`) project-to-project
 * dependency edges. Projects inside collapsed initiatives roll up via `projectHiddenInto`, self-loops
 * are suppressed, and shared projects visible under multiple expanded initiatives pick the nearest/shared-container
 * pair by `sharedRowKeyPrefixDepth` + minimum vertical distance (unless `fanOutMode === 'all'`).
 */
export function resolveProjectDependencyEdges({
  projectRelations,
  bars,
  milestoneAnchors = [],
  projectHiddenInto,
  rowLabels,
  projectsById,
  initiativesById,
  violatedRelationIds,
  fanOutMode = 'nearest',
}: ResolveProjectDependencyEdgesOptions): DependencyEdge[] {
  if (projectRelations.length === 0 || (bars.length === 0 && milestoneAnchors.length === 0)) return [];

  const barsByRowKey = new Map<string, BarRect>();
  const barsByProjectId = new Map<string, BarRect[]>();
  for (const bar of bars) {
    if (!isValidBarRect(bar)) continue;
    if (!barsByRowKey.has(bar.rowKey)) {
      barsByRowKey.set(bar.rowKey, bar);
    }
    const pid = projectIdFromBarRowKey(bar.rowKey);
    if (pid) {
      let list = barsByProjectId.get(pid);
      if (!list) {
        list = [];
        barsByProjectId.set(pid, list);
      }
      list.push(bar);
    }
  }

  const milestoneAnchorsByProjAndId = new Map<string, BarRect[]>();
  for (const ma of milestoneAnchors) {
    if (!isValidBarRect(ma)) continue;
    const pid = projectIdFromBarRowKey(ma.rowKey);
    const msId = ma.id.startsWith('ms:') ? ma.id.slice(3) : ma.id;
    if (!pid || !msId) continue;
    const key = `${pid}::${msId}`;
    let list = milestoneAnchorsByProjAndId.get(key);
    if (!list) {
      list = [];
      milestoneAnchorsByProjAndId.set(key, list);
    }
    list.push(ma);
  }

  const resolveEndpointLabel = (
    barKey: string,
    hiddenAnchor: string | undefined,
    projectId: string,
    anchorType: ProjectRelationNode['anchorType'],
    milestoneId: string | null,
  ): string => {
    const baseKey = stripMilestoneAnchorSuffix(barKey);
    const projInfo = projectsById?.get(projectId);
    const fromRows = rowLabels?.get(baseKey);
    let baseLabel = fromRows;
    if (!baseLabel && hiddenAnchor) {
      const initId = initiativeIdFromBarRowKey(hiddenAnchor);
      baseLabel = initId ? initiativesById?.get(initId)?.name : undefined;
    }
    if (!baseLabel) {
      baseLabel = projInfo?.name ?? baseKey;
    }
    if (!hiddenAnchor && anchorType === 'milestone' && milestoneId) {
      const msName = projInfo?.milestones?.find((m) => m.id === milestoneId)?.name;
      if (msName) return `${baseLabel} · ${msName}`;
    }
    return baseLabel;
  };

  const edges = new Map<string, DependencyEdge>();

  const recordEdge = (
    sourceBar: BarRect,
    targetBar: BarRect,
    rel: ProjectRelationNode,
    srcHidden: string | undefined,
    dstHidden: string | undefined,
  ) => {
    const sourceId = sourceBar.rowKey;
    const targetId = targetBar.rowKey;
    if (stripMilestoneAnchorSuffix(sourceId) === stripMilestoneAnchorSuffix(targetId)) return;

    const fromSide: ArrowExitSide = rel.anchorType === 'start' ? 'left' : 'right';
    const toSide: ArrowEntrySide = rel.relatedAnchorType === 'end' ? 'right' : 'left';
    const kind: DependencyEdgeKind = 'project';
    const key = `${kind}:${sourceId}:${rel.anchorType}->${targetId}:${rel.relatedAnchorType}`;
    let edge = edges.get(key);
    if (!edge) {
      const nextEdge: DependencyEdge = compact({
        kind,
        sourceId,
        targetId,
        fromSide: fromSide === 'left' ? ('left' as const) : undefined,
        toSide: toSide === 'right' ? ('right' as const) : undefined,
        fromAnchor: rel.anchorType !== 'end' ? rel.anchorType : undefined,
        toAnchor: rel.relatedAnchorType !== 'start' ? rel.relatedAnchorType : undefined,
        members: [] as DependencyEdge['members'],
        crossProject: true,
        sourceLabel: resolveEndpointLabel(sourceId, srcHidden, rel.projectId, rel.anchorType, rel.projectMilestoneId),
        targetLabel: resolveEndpointLabel(
          targetId,
          dstHidden,
          rel.relatedProjectId,
          rel.relatedAnchorType,
          rel.relatedProjectMilestoneId,
        ),
        readOnly: true,
      });
      edge = nextEdge;
      edges.set(key, edge);
    }
    const memberSrc = `proj:${rel.projectId}`;
    const memberDst = `proj:${rel.relatedProjectId}`;
    const isViolated = violatedRelationIds ? violatedRelationIds.has(rel.id) : undefined;
    const existingMember = edge.members.find((m) => m.sourceId === memberSrc && m.targetId === memberDst);
    if (!existingMember) {
      edge.members.push(
        compact({
          sourceId: memberSrc,
          targetId: memberDst,
          violated: isViolated,
        }),
      );
    } else if (isViolated) {
      existingMember.violated = true;
    }
  };

  for (const rel of projectRelations) {
    if (!rel.projectId || !rel.relatedProjectId || rel.projectId === rel.relatedProjectId) continue;

    const srcHidden = projectHiddenInto?.get(`proj:${rel.projectId}`) ?? projectHiddenInto?.get(rel.projectId);
    const dstHidden =
      projectHiddenInto?.get(`proj:${rel.relatedProjectId}`) ?? projectHiddenInto?.get(rel.relatedProjectId);
    const srcAnchor = srcHidden ?? `proj:${rel.projectId}`;
    const dstAnchor = dstHidden ?? `proj:${rel.relatedProjectId}`;
    if (srcAnchor === dstAnchor) continue;

    const srcExact = srcHidden ? barsByRowKey.get(srcHidden) : undefined;
    const dstExact = dstHidden ? barsByRowKey.get(dstHidden) : undefined;
    const srcCandidates = srcHidden
      ? srcExact
        ? [srcExact]
        : []
      : rel.anchorType === 'milestone'
        ? rel.projectMilestoneId
          ? (milestoneAnchorsByProjAndId.get(`${rel.projectId}::${rel.projectMilestoneId}`) ?? [])
          : []
        : (barsByProjectId.get(rel.projectId) ?? []);
    const dstCandidates = dstHidden
      ? dstExact
        ? [dstExact]
        : []
      : rel.relatedAnchorType === 'milestone'
        ? rel.relatedProjectMilestoneId
          ? (milestoneAnchorsByProjAndId.get(`${rel.relatedProjectId}::${rel.relatedProjectMilestoneId}`) ?? [])
          : []
        : (barsByProjectId.get(rel.relatedProjectId) ?? []);
    if (srcCandidates.length === 0 || dstCandidates.length === 0) continue;

    if (fanOutMode === 'all') {
      for (const s of srcCandidates) {
        for (const d of dstCandidates) {
          if (s.rowKey !== d.rowKey) {
            recordEdge(s, d, rel, srcHidden, dstHidden);
          }
        }
      }
      continue;
    }

    let bestSource: BarRect | undefined;
    let bestTarget: BarRect | undefined;
    let bestDepth = -1;
    let bestDist = Infinity;

    for (const s of srcCandidates) {
      for (const d of dstCandidates) {
        if (s.rowKey === d.rowKey) continue;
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

    if (bestSource && bestTarget) {
      recordEdge(bestSource, bestTarget, rel, srcHidden, dstHidden);
    }
  }

  return [...edges.values()];
}
