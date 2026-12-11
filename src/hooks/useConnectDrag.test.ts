// @vitest-environment happy-dom
import { act, createElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTask } from '@/test/factories';
import type { Task } from '@/types';
import { ARROWHEAD_TIP_GAP, type BarRect } from '@/utils/dependencyArrows';
import { hitTestBars, resolveConnectPreview, useConnectDrag, type UseConnectDragResult } from './useConnectDrag';

const makeBar = (
  id: string,
  left: number,
  right: number,
  top: number,
  bottom: number,
  overrides: Partial<BarRect> = {},
): BarRect => ({
  rowKey: id,
  id,
  left,
  right,
  top,
  bottom,
  centerY: (top + bottom) / 2,
  connectable: true,
  ...overrides,
});

describe('hitTestBars', () => {
  const bars: BarRect[] = [
    makeBar('project-group:proj-1', 200, 700, 10, 32, { connectable: false }),
    makeBar('proj:proj-1', 200, 600, 40, 64, { connectable: false }),
    makeBar('ENG-1', 300, 380, 100, 124),
    makeBar('ENG-2', 440, 520, 144, 168),
    makeBar('ENG-3', 600, 680, 188, 212),
  ];

  it('matches an issue bar within inclusive bounds and ignores non-connectable and excluded bars', () => {
    expect(hitTestBars(bars, 340, 112)?.id).toBe('ENG-1');
    expect(hitTestBars(bars, 300, 100)?.id).toBe('ENG-1');
    expect(hitTestBars(bars, 380, 124)?.id).toBe('ENG-1');

    // Excluded source id -> null
    expect(hitTestBars(bars, 340, 112, 'ENG-1')).toBeNull();

    // Project summary bar & project row bar -> ignored even when pointer is inside bounds
    expect(hitTestBars(bars, 350, 20)).toBeNull();
    expect(hitTestBars(bars, 350, 52)).toBeNull();

    // Empty gutter -> null
    expect(hitTestBars(bars, 400, 112)).toBeNull();
  });
});

describe('resolveConnectPreview', () => {
  const bars: BarRect[] = [
    makeBar('ENG-1', 300, 380, 100, 124),
    makeBar('ENG-2', 440, 520, 144, 168),
    makeBar('ENG-3', 600, 680, 188, 212),
  ];
  const tasks = [
    makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: ['ENG-2'] }),
    makeTask({ id: 'ENG-2', uuid: 'u-2', blockedBy: ['ENG-1'] }),
    makeTask({ id: 'ENG-3', uuid: 'u-3' }),
  ];

  it('detects cycles when dragging blocks onto an upstream blocker and snaps arrowhead 3px short of target left', () => {
    const preview = resolveConnectPreview({
      bars,
      tasks,
      sourceId: 'ENG-2',
      direction: 'blocks',
      pointerX: 340,
      pointerY: 112,
    });
    expect(preview).not.toBeNull();
    expect(preview?.target).toEqual({ id: 'ENG-1', isCycle: true });
    expect(preview?.previewPath.isCycle).toBe(true);

    const headCoords = (preview?.previewPath.headPath.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(headCoords[2]).toBe(300 - ARROWHEAD_TIP_GAP);
    expect(headCoords[3]).toBe(112);
  });

  it('detects cycles in blockedBy direction (dragging blockedBy from ENG-1 onto ENG-2)', () => {
    const preview = resolveConnectPreview({
      bars,
      tasks,
      sourceId: 'ENG-1',
      direction: 'blockedBy',
      pointerX: 480,
      pointerY: 156,
    });
    expect(preview?.target).toEqual({ id: 'ENG-2', isCycle: true });
  });

  it('marks valid targets non-cycle and snaps free pointer tip to cursor for blocks direction', () => {
    const valid = resolveConnectPreview({
      bars,
      tasks,
      sourceId: 'ENG-2',
      direction: 'blocks',
      pointerX: 640,
      pointerY: 200,
    });
    expect(valid?.target).toEqual({ id: 'ENG-3', isCycle: false });
    expect(valid?.previewPath.isCycle).toBe(false);
    const validHead = (valid?.previewPath.headPath.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(validHead[2]).toBe(600 - ARROWHEAD_TIP_GAP);
    expect(validHead[3]).toBe(200);

    const free = resolveConnectPreview({
      bars,
      tasks,
      sourceId: 'ENG-2',
      direction: 'blocks',
      pointerX: 550,
      pointerY: 250,
    });
    expect(free?.target).toBeNull();
    const freeHead = (free?.previewPath.headPath.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(freeHead[2]).toBe(550);
    expect(freeHead[3]).toBe(250);
  });

  it('disambiguates source bar by sourceRowKey when provided', () => {
    const dupBars: BarRect[] = [
      makeBar('ENG-1', 100, 180, 40, 64, { rowKey: 'init:1/ENG-1' }),
      makeBar('ENG-1', 100, 180, 140, 164, { rowKey: 'init:2/ENG-1' }),
    ];
    const preview = resolveConnectPreview({
      bars: dupBars,
      tasks,
      sourceId: 'ENG-1',
      sourceRowKey: 'init:2/ENG-1',
      direction: 'blocks',
      pointerX: 250,
      pointerY: 152,
    });
    expect(preview?.previewPath.stemPath.startsWith('M 180 152')).toBe(true);
  });

  it('returns null for an unknown sourceId and computes snapped and free blockedBy arrowheads', () => {
    expect(
      resolveConnectPreview({
        bars,
        tasks,
        sourceId: 'MISSING',
        direction: 'blocks',
        pointerX: 400,
        pointerY: 120,
      }),
    ).toBeNull();

    // Snapped blockedBy: arrow runs from ENG-1.right (380, 112) into ENG-3.left (600, 200)
    const snapped = resolveConnectPreview({
      bars,
      tasks,
      sourceId: 'ENG-3',
      direction: 'blockedBy',
      pointerX: 340,
      pointerY: 112,
    });
    expect(snapped?.target).toEqual({ id: 'ENG-1', isCycle: false });
    expect(snapped?.previewPath.stemPath.startsWith('M 380 112')).toBe(true);
    const snappedHead = (snapped?.previewPath.headPath.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(snappedHead[2]).toBe(600 - ARROWHEAD_TIP_GAP);
    expect(snappedHead[3]).toBe(200);

    // Free pointer blockedBy: arrow runs from pointer (350, 240) into ENG-3.left (600, 200)
    const free = resolveConnectPreview({
      bars,
      tasks,
      sourceId: 'ENG-3',
      direction: 'blockedBy',
      pointerX: 350,
      pointerY: 240,
    });
    expect(free?.target).toBeNull();
    expect(free?.previewPath.stemPath.startsWith('M 350 240')).toBe(true);
    const freeHead = (free?.previewPath.headPath.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(freeHead[2]).toBe(600 - ARROWHEAD_TIP_GAP);
    expect(freeHead[3]).toBe(200);
  });

  it('previews top/bottom vertical arrowheads when snapping onto an overlapping target bar', () => {
    const overlapBars: BarRect[] = [makeBar('SRC', 100, 200, 6, 30), makeBar('DST', 150, 320, 42, 66)];
    const overlapTasks = [makeTask({ id: 'SRC', uuid: 'u-s' }), makeTask({ id: 'DST', uuid: 'u-d' })];

    const topPreview = resolveConnectPreview({
      bars: overlapBars,
      tasks: overlapTasks,
      sourceId: 'SRC',
      direction: 'blocks',
      pointerX: 220,
      pointerY: 54,
    });
    expect(topPreview?.target).toEqual({ id: 'DST', isCycle: false });
    const topHead = (topPreview?.previewPath.headPath.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(topHead[2]).toBe(210);
    expect(topHead[3]).toBe(42 - ARROWHEAD_TIP_GAP);

    // BlockedBy from wide upper bar onto overlapping lower bar -> lower bar enters upper bar's bottom edge
    const bottomBars: BarRect[] = [makeBar('UPPER', 150, 320, 6, 30), makeBar('LOWER', 100, 200, 42, 66)];
    const bottomTasks = [makeTask({ id: 'UPPER', uuid: 'u-u' }), makeTask({ id: 'LOWER', uuid: 'u-l' })];
    const bottomPreview = resolveConnectPreview({
      bars: bottomBars,
      tasks: bottomTasks,
      sourceId: 'UPPER',
      direction: 'blockedBy',
      pointerX: 150,
      pointerY: 54,
    });
    expect(bottomPreview?.target).toEqual({ id: 'LOWER', isCycle: false });
    expect(bottomPreview?.previewPath.stemPath).toContain('V 37');
    const bottomHead = (bottomPreview?.previewPath.headPath.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(bottomHead[2]).toBe(210);
    expect(bottomHead[3]).toBe(30 + ARROWHEAD_TIP_GAP);
  });
});

describe('useConnectDrag', () => {
  let host: HTMLDivElement;
  let container: HTMLDivElement;
  let scrollContainer: HTMLDivElement;
  let root: Root;
  let current: UseConnectDragResult | null = null;

  function Harness({
    bars,
    tasks,
    onCreate,
    withScrollViewport = false,
    frozenColsWidth = 0,
    stickyHeaderHeight = 0,
  }: {
    bars: readonly BarRect[];
    tasks: readonly Task[];
    onCreate: (sourceTaskId: string, targetTaskId: string) => void;
    withScrollViewport?: boolean;
    frozenColsWidth?: number;
    stickyHeaderHeight?: number;
  }) {
    const containerRef = useRef(container);
    const scrollRef = useRef<HTMLDivElement | null>(withScrollViewport ? scrollContainer : null);
    current = useConnectDrag({
      layout: { bars },
      tasks,
      onCreate,
      containerRef,
      ...(withScrollViewport ? { scrollContainerRef: scrollRef } : {}),
      frozenColsWidth,
      stickyHeaderHeight,
    });
    return null;
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    container = document.createElement('div');
    scrollContainer = document.createElement('div');
    container.getBoundingClientRect = () => ({
      left: 10,
      top: 20,
      right: 1010,
      bottom: 620,
      width: 1000,
      height: 600,
      x: 10,
      y: 20,
      toJSON: () => {},
    });
    document.body.appendChild(host);
    document.body.appendChild(container);
    document.body.appendChild(scrollContainer);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root.unmount();
    });
    host.remove();
    container.remove();
    scrollContainer.remove();
    document.body.style.cursor = '';
    current = null;
    vi.unstubAllGlobals();
  });

  it('tracks target/previewPath declaratively, invokes onCreate on drop, and cancels cleanly on Escape', async () => {
    const bars: BarRect[] = [
      makeBar('ENG-1', 300, 380, 100, 124),
      makeBar('ENG-2', 440, 520, 144, 168),
      makeBar('ENG-3', 600, 680, 188, 212),
    ];
    const tasks = [
      makeTask({ id: 'ENG-1', uuid: 'u-1', blocks: ['ENG-2'] }),
      makeTask({ id: 'ENG-2', uuid: 'u-2', blockedBy: ['ENG-1'] }),
      makeTask({ id: 'ENG-3', uuid: 'u-3' }),
    ];
    const onCreate = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root.render(createElement(Harness, { bars, tasks, onCreate }));
    });

    const firstHandle = current?.handleConnectStart;
    await act(async () => {
      await Promise.resolve();
      root.render(createElement(Harness, { bars: [...bars], tasks: [...tasks], onCreate }));
    });
    // Callback remains referentially stable across layout/task identity changes
    expect(current?.handleConnectStart).toBe(firstHandle);

    // Start dragging from ENG-2 ("blocks")
    await act(async () => {
      await Promise.resolve();
      current?.handleConnectStart('ENG-2', 'blocks', {
        currentTarget: container,
      } as unknown as React.MouseEvent);
    });
    expect(current?.isConnecting).toBe(true);
    expect(document.body.style.cursor).toBe('crosshair');

    // Move over ENG-1 (container offset 10, 20 -> clientX=350, clientY=132 -> local 340, 112)
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 350, clientY: 132 }));
    });
    expect(current?.target).toEqual({ id: 'ENG-1', isCycle: true });
    expect(current?.previewPath?.isCycle).toBe(true);

    // Cancel via Escape -> resets state without calling onCreate
    await act(async () => {
      await Promise.resolve();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(current?.isConnecting).toBe(false);
    expect(current?.target).toBeNull();
    expect(current?.previewPath).toBeNull();
    expect(onCreate).not.toHaveBeenCalled();

    // Start dragging from ENG-3 ("blockedBy") and drop onto ENG-1 -> onCreate('ENG-1', 'ENG-3')
    await act(async () => {
      await Promise.resolve();
      current?.handleConnectStart('ENG-3', 'blockedBy', {
        currentTarget: container,
      } as unknown as React.MouseEvent);
    });
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 350, clientY: 132 }));
    });
    expect(current?.target).toEqual({ id: 'ENG-1', isCycle: false });
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 350, clientY: 132 }));
    });
    expect(onCreate).toHaveBeenCalledWith('ENG-1', 'ENG-3');
    expect(current?.isConnecting).toBe(false);

    // Start dragging from ENG-2 ("blocks") and drop onto ENG-3 -> onCreate('ENG-2', 'ENG-3')
    await act(async () => {
      await Promise.resolve();
      current?.handleConnectStart('ENG-2', 'blocks', {
        currentTarget: container,
      } as unknown as React.MouseEvent);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 650, clientY: 220 }));
    });
    expect(onCreate).toHaveBeenCalledWith('ENG-2', 'ENG-3');

    // Dropping on empty space or self does not invoke onCreate and resets cursor
    onCreate.mockClear();
    await act(async () => {
      await Promise.resolve();
      current?.handleConnectStart('ENG-2', 'blocks', {
        currentTarget: container,
      } as unknown as React.MouseEvent);
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 400, clientY: 132 }));
    });
    expect(onCreate).not.toHaveBeenCalled();
    expect(document.body.style.cursor).toBe('');
  });

  it('extracts sourceRowKey from ancestor [data-row-key] and cleans up listeners/cursor on unmount mid-drag', async () => {
    const bars: BarRect[] = [
      makeBar('ENG-1', 300, 380, 40, 64, { rowKey: 'init:1/ENG-1' }),
      makeBar('ENG-1', 300, 380, 140, 164, { rowKey: 'init:2/ENG-1' }),
      makeBar('ENG-2', 440, 520, 188, 212),
    ];
    const tasks = [makeTask({ id: 'ENG-1', uuid: 'u-1' }), makeTask({ id: 'ENG-2', uuid: 'u-2' })];
    const onCreate = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root.render(createElement(Harness, { bars, tasks, onCreate }));
    });

    const row = document.createElement('div');
    row.setAttribute('data-row-key', 'init:2/ENG-1');
    const dot = document.createElement('button');
    row.appendChild(dot);

    await act(async () => {
      await Promise.resolve();
      current?.handleConnectStart('ENG-1', 'blocks', {
        currentTarget: dot,
      } as unknown as React.MouseEvent);
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 410, clientY: 220 }));
    });
    expect(current?.previewPath?.stemPath.startsWith('M 380 152')).toBe(true);

    // Unmount mid-drag -> restores cursor and removes mouseup listener so dropping afterward is a no-op
    await act(async () => {
      await Promise.resolve();
      root.unmount();
    });
    expect(document.body.style.cursor).toBe('');
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 490, clientY: 220 }));
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('ignores target bars occluded behind frozen columns, sticky header, or outside the scroll viewport', async () => {
    // Scrolled horizontally by 120px and vertically by 60px inside an 800x400 viewport at (10, 20)
    container.getBoundingClientRect = () => ({
      left: 10 - 120,
      top: 20 - 60,
      right: 10 - 120 + 1000,
      bottom: 20 - 60 + 600,
      width: 1000,
      height: 600,
      x: 10 - 120,
      y: 20 - 60,
      toJSON: () => {},
    });
    Object.defineProperty(scrollContainer, 'clientWidth', { configurable: true, value: 800 });
    Object.defineProperty(scrollContainer, 'clientHeight', { configurable: true, value: 400 });
    scrollContainer.getBoundingClientRect = () => ({
      left: 10,
      top: 20,
      right: 810,
      bottom: 420,
      width: 800,
      height: 400,
      x: 10,
      y: 20,
      toJSON: () => {},
    });

    const bars: BarRect[] = [
      // Under frozen column (frozenColsWidth = 220 -> visible clientX >= 230, which is local x >= 340)
      makeBar('ENG-FROZEN', 240, 320, 140, 164),
      // Under sticky header (stickyHeaderHeight = 92 -> visible clientY >= 112, which is local y >= 152)
      makeBar('ENG-HEADER', 420, 500, 100, 124),
      // Visible target bar (local x 420..500 -> clientX 310..390; local y 200..224 -> clientY 160..184)
      makeBar('ENG-VISIBLE', 420, 500, 200, 224),
    ];
    const tasks = [
      makeTask({ id: 'ENG-FROZEN', uuid: 'u-f' }),
      makeTask({ id: 'ENG-HEADER', uuid: 'u-h' }),
      makeTask({ id: 'ENG-VISIBLE', uuid: 'u-v' }),
    ];
    const onCreate = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root.render(
        createElement(Harness, {
          bars,
          tasks,
          onCreate,
          withScrollViewport: true,
          frozenColsWidth: 220,
          stickyHeaderHeight: 92,
        }),
      );
    });

    await act(async () => {
      await Promise.resolve();
      current?.handleConnectStart('ENG-VISIBLE', 'blocks', {
        currentTarget: container,
      } as unknown as React.MouseEvent);
    });

    // Hovering over frozen column where ENG-FROZEN sits (clientX = 170 -> local x = 280, clientY = 112 -> local y = 152)
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 170, clientY: 112 }));
    });
    expect(current?.target).toBeNull();

    // Hovering over sticky header where ENG-HEADER sits (clientX = 350 -> local x = 460, clientY = 72 -> local y = 112)
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 350, clientY: 72 }));
    });
    expect(current?.target).toBeNull();

    // Dropping on the frozen-occluded bar does not create a dependency
    await act(async () => {
      await Promise.resolve();
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 170, clientY: 112 }));
    });
    expect(onCreate).not.toHaveBeenCalled();
  });
});
