// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARROWHEAD_TIP_GAP, type BarRect, type DependencyEdge, type ObstacleRect } from '@/utils/dependencyArrows';
import DependencyArrows, {
  NORMAL_ARROW_COLOR_DARK,
  NORMAL_ARROW_COLOR_LIGHT,
  PROJECT_ARROW_COLOR_DARK,
  PROJECT_ARROW_COLOR_LIGHT,
} from './DependencyArrows';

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

  function makeBar(
    id: string,
    rect: { left: number; right: number; top: number; bottom: number },
    rowKey = id,
  ): BarRect {
    return {
      rowKey,
      id,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      centerY: (rect.top + rect.bottom) / 2,
    };
  }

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
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('B', { left: 100, right: 200, top: 90, bottom: 110 }),
      makeBar('T', { left: 400, right: 500, top: 190, bottom: 210 }),
    ];

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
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
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('T', { left: 400, right: 500, top: 190, bottom: 210 }),
    ];

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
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
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('T', { left: 400, right: 500, top: 190, bottom: 210 }),
    ];

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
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
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('B', { left: 100, right: 200, top: 90, bottom: 110 }),
      makeBar('T', { left: 400, right: 500, top: 190, bottom: 210 }),
    ];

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
          bars={bars}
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
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('B', { left: 100, right: 200, top: 90, bottom: 110 }),
      makeBar('T', { left: 400, right: 500, top: 190, bottom: 210 }),
    ];

    const crossEdges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: true },
      { sourceId: 'B', targetId: 'T', members: [{ sourceId: 'B', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={crossEdges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          contentWidth={1000}
        />,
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
          bars={bars}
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
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('T', { left: 400, right: 500, top: 190, bottom: 210 }),
    ];

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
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
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('B', { left: 200, right: 300, top: 90, bottom: 110 }),
      makeBar('C', { left: 400, right: 500, top: 140, bottom: 160 }),
      makeBar('X', { left: 600, right: 700, top: 40, bottom: 60 }),
      makeBar('Y', { left: 800, right: 900, top: 140, bottom: 160 }),
    ];

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'B', members: [{ sourceId: 'A', targetId: 'B' }], crossProject: false },
      { sourceId: 'B', targetId: 'C', members: [{ sourceId: 'B', targetId: 'C' }], crossProject: false },
      { sourceId: 'X', targetId: 'Y', members: [{ sourceId: 'X', targetId: 'Y' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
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
    const bars: BarRect[] = [
      makeBar('P', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('Q', { left: 300, right: 400, top: 100, bottom: 120 }),
    ];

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
          bars={bars}
          depViolations={depViolations}
          contentWidth={1000}
        />,
      );
    });

    const title = container?.querySelector('svg g title');
    expect(title?.textContent).toContain('3 dependencies (1 conflict)');
  });

  it('adds role="button" and tabIndex={0}, selects on Enter/Space, and removes selected arrow on Delete/Backspace', async () => {
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('T', { left: 300, right: 400, top: 100, bottom: 120 }),
    ];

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
          bars={bars}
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
          bars={bars}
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

  it('guards zero-size rects and disambiguates duplicate bar IDs', async () => {
    const bars: BarRect[] = [
      makeBar('ZERO', { left: 0, right: 0, top: 0, bottom: 0 }),
      makeBar('A', { left: 100, right: 200, top: 40, bottom: 60 }, 'init:1/proj:shared/A'),
      makeBar('A', { left: 100, right: 200, top: 240, bottom: 260 }, 'init:2/proj:shared/A'),
      makeBar('B', { left: 300, right: 400, top: 280, bottom: 300 }, 'init:2/proj:only2/B'),
    ];

    const edges: DependencyEdge[] = [
      { sourceId: 'ZERO', targetId: 'B', members: [{ sourceId: 'ZERO', targetId: 'B' }], crossProject: false },
      { sourceId: 'A', targetId: 'B', members: [{ sourceId: 'A', targetId: 'B' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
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

    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('T', { left: 300, right: 400, top: 100, bottom: 120 }),
    ];

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'T', members: [{ sourceId: 'A', targetId: 'T' }], crossProject: false },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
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

  it('renders kind="milestone" arrows with dotted --color-milestone stroke, open amber ring terminus, and zero hit-targets', async () => {
    const barA = setupTaskBar('A', { left: 0, right: 100, top: 100, bottom: 124 });
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 100, bottom: 124 }),
      makeBar('ms:ms-1', { left: 300, right: 314, top: 53, bottom: 67 }),
    ];

    const edges: DependencyEdge[] = [
      {
        kind: 'milestone',
        sourceId: 'A',
        targetId: 'ms:ms-1',
        members: [{ sourceId: 'A', targetId: 'ms:ms-1' }],
        crossProject: false,
      },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
    });

    const stem = container?.querySelector('path[data-arrow-kind="milestone"][data-arrow-source="A"]');
    expect(stem).not.toBeNull();
    expect(stem?.getAttribute('stroke')).toBe('var(--color-milestone)');
    expect(stem?.getAttribute('stroke-dasharray')).toBe('3 3');
    expect(stem?.getAttribute('stroke-width')).toBe('1.25');

    const ring = container?.querySelector('circle[data-milestone-arrow-terminus="A->ms:ms-1"]');
    expect(ring).not.toBeNull();
    expect(ring?.getAttribute('fill')).toBe('var(--color-bg-primary)');
    expect(ring?.getAttribute('stroke')).toBe('var(--color-milestone)');

    expect(container?.querySelector('[data-arrow-hit-target="A->ms:ms-1"]')).toBeNull();
    expect(container?.querySelector('[data-arrow-head="A->ms:ms-1"]')).toBeNull();

    // Hovering source bar highlights milestone arrow in foreground group
    await act(async () => {
      await Promise.resolve();
      barA.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    const fgStem = container?.querySelector('path[data-arrow-kind="milestone"][data-arrow-source="A"]');
    expect(fgStem?.getAttribute('data-highlighted')).toBe('true');
    expect(fgStem?.getAttribute('stroke-width')).toBe('1.75');
  });

  it('renders vertical top and bottom arrowheads 3px clear of bar edges and updates live during activeBarDrag', async () => {
    const bars: BarRect[] = [
      makeBar('TOP_SRC', { left: 100, right: 200, top: 6, bottom: 30 }),
      makeBar('TARGET', { left: 150, right: 320, top: 42, bottom: 66 }),
      makeBar('BOT_SRC', { left: 120, right: 240, top: 78, bottom: 102 }),
      makeBar('NARROW', { left: 195, right: 209, top: 114, bottom: 138 }),
    ];

    const edges: DependencyEdge[] = [
      {
        sourceId: 'TOP_SRC',
        targetId: 'TARGET',
        members: [{ sourceId: 'TOP_SRC', targetId: 'TARGET' }],
        crossProject: false,
      },
      {
        sourceId: 'BOT_SRC',
        targetId: 'TARGET',
        members: [{ sourceId: 'BOT_SRC', targetId: 'TARGET' }],
        crossProject: false,
      },
      {
        sourceId: 'TOP_SRC',
        targetId: 'NARROW',
        members: [{ sourceId: 'TOP_SRC', targetId: 'NARROW' }],
        crossProject: false,
      },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
    });

    // TOP_SRC -> TARGET enters target.top (42) at x = 210 with downward arrowhead tip at y = 39 (42 - 3)
    const topStem = container?.querySelector('path[data-arrow-source="TOP_SRC"][data-arrow-target="TARGET"]');
    const topHead = container?.querySelector('path[data-arrow-head="TOP_SRC->TARGET"]');
    expect(topStem?.getAttribute('d')).toContain('V 35');
    const topHeadCoords = (topHead?.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(topHeadCoords[2]).toBe(210);
    expect(topHeadCoords[3]).toBe(42 - ARROWHEAD_TIP_GAP);

    // BOT_SRC -> TARGET enters target.bottom (66) at x = 250 with upward arrowhead tip at y = 69 (66 + 3)
    const botStem = container?.querySelector('path[data-arrow-source="BOT_SRC"][data-arrow-target="TARGET"]');
    const botHead = container?.querySelector('path[data-arrow-head="BOT_SRC->TARGET"]');
    expect(botStem?.getAttribute('d')).toContain('V 73');
    const botHeadCoords = (botHead?.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(botHeadCoords[2]).toBe(250);
    expect(botHeadCoords[3]).toBe(66 + ARROWHEAD_TIP_GAP);

    // Narrow bar (width = 14px < 16px) falls back to left entry (tipX = 195 - 3 = 192, tipY = 126)
    const narrowHead = container?.querySelector('path[data-arrow-head="TOP_SRC->NARROW"]');
    const narrowHeadCoords = (narrowHead?.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(narrowHeadCoords[2]).toBe(195 - ARROWHEAD_TIP_GAP);
    expect(narrowHeadCoords[3]).toBe(126);

    // Live activeBarDrag shifts TARGET right beyond dx >= 22 -> smoothly switches TOP_SRC->TARGET back to left entry
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          timelineLeft={0}
          contentWidth={1000}
          activeBarDrag={{ rowKey: 'TARGET', id: 'TARGET', barLeft: 300, barRight: 470 }}
        />,
      );
    });

    const draggedHeadCoords = (topHead?.getAttribute('d')?.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(draggedHeadCoords[2]).toBe(300 - ARROWHEAD_TIP_GAP);
    expect(draggedHeadCoords[3]).toBe(54);
  });

  it('promotes critical and rolled-up critical arrows to foreground strokeWidth 2.5 (3 when selected) and dims background arrows to opacity 0.18', async () => {
    const bars: BarRect[] = [
      makeBar('A', { left: 0, right: 100, top: 40, bottom: 60 }),
      makeBar('B', { left: 200, right: 300, top: 90, bottom: 110 }),
      makeBar('C', { left: 200, right: 260, top: 140, bottom: 160 }),
      makeBar('D', { left: 400, right: 500, top: 190, bottom: 210 }),
      makeBar('P1', { left: 0, right: 120, top: 240, bottom: 260 }),
      makeBar('P2', { left: 300, right: 420, top: 290, bottom: 310 }),
    ];

    const edges: DependencyEdge[] = [
      { sourceId: 'A', targetId: 'B', members: [{ sourceId: 'A', targetId: 'B' }], crossProject: false },
      { sourceId: 'A', targetId: 'C', members: [{ sourceId: 'A', targetId: 'C' }], crossProject: true },
      { sourceId: 'B', targetId: 'D', members: [{ sourceId: 'B', targetId: 'D' }], crossProject: false },
      // Rolled-up edge whose visible endpoints are P1->P2 while critical task-level member is SUB-1->SUB-2
      { sourceId: 'P1', targetId: 'P2', members: [{ sourceId: 'SUB-1', targetId: 'SUB-2' }], crossProject: false },
    ];
    const criticalEdgeKeys = new Set(['A->B', 'B->D', 'SUB-1->SUB-2']);
    const depViolations = new Map<string, string[]>([['D', ['B']]]);

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          depViolations={depViolations}
          contentWidth={1000}
          showCriticalPath={true}
          criticalEdgeKeys={criticalEdgeKeys}
        />,
      );
    });

    const bgGroup = container?.querySelector('g[data-arrow-group="background"]');
    expect(bgGroup).not.toBeNull();
    expect(bgGroup?.getAttribute('opacity')).toBe('0.18');
    expect(bgGroup?.querySelector('path[data-arrow-source="A"][data-arrow-target="C"]')).not.toBeNull();

    const abPath = container?.querySelector('path[data-arrow-source="A"][data-arrow-target="B"]');
    const bdPath = container?.querySelector('path[data-arrow-source="B"][data-arrow-target="D"]');
    const rollupPath = container?.querySelector('path[data-arrow-source="P1"][data-arrow-target="P2"]');
    expect(abPath?.closest('g[data-arrow-group="background"]')).toBeNull();
    expect(bdPath?.closest('g[data-arrow-group="background"]')).toBeNull();
    expect(rollupPath?.closest('g[data-arrow-group="background"]')).toBeNull();

    expect(abPath?.getAttribute('data-critical')).toBe('true');
    expect(abPath?.getAttribute('stroke-width')).toBe('2.5');
    expect(abPath?.getAttribute('stroke')).toBe('#f43f5e');

    // Violated critical arrow keeps conflict color #f97316 and strokeWidth 2.5
    expect(bdPath?.getAttribute('data-critical')).toBe('true');
    expect(bdPath?.getAttribute('stroke-width')).toBe('2.5');
    expect(bdPath?.getAttribute('stroke')).toBe('#f97316');

    expect(rollupPath?.getAttribute('data-critical')).toBe('true');
    expect(rollupPath?.getAttribute('stroke-width')).toBe('2.5');

    // Selecting a critical arrow elevates strokeWidth to 3 and temporarily focuses selection (0.15 bg)
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          depViolations={depViolations}
          contentWidth={1000}
          showCriticalPath={true}
          criticalEdgeKeys={criticalEdgeKeys}
          selectedArrow={{ sourceId: 'A', targetId: 'B' }}
        />,
      );
    });
    expect(container?.querySelector('g[data-arrow-group="background"]')?.getAttribute('opacity')).toBe('0.15');
    expect(abPath?.getAttribute('stroke-width')).toBe('3');
  });

  it('renders read-only project dependency arrows with purple 4 3 dashed stroke, read-only ARIA label, and Delete/Backspace no-op (IT-226)', async () => {
    document.documentElement.classList.remove('light');
    const bars: BarRect[] = [
      makeBar('proj:p1', { left: 0, right: 120, top: 40, bottom: 64 }),
      makeBar('proj:p2', { left: 300, right: 440, top: 120, bottom: 144 }),
    ];
    const edges: DependencyEdge[] = [
      {
        kind: 'project',
        sourceId: 'proj:p1',
        targetId: 'proj:p2',
        members: [{ sourceId: 'proj:p1', targetId: 'proj:p2' }],
        crossProject: true,
        sourceLabel: 'Alpha Project',
        targetLabel: 'Beta Project',
        readOnly: true,
      },
    ];
    const onSelectArrow = vi.fn();
    const onRemoveArrow = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          contentWidth={1000}
          selectedArrow={null}
          onSelectArrow={onSelectArrow}
          onRemoveArrow={onRemoveArrow}
        />,
      );
    });

    const stem = container?.querySelector('path[data-arrow-source="proj:p1"][data-arrow-target="proj:p2"]');
    const head = container?.querySelector('path[data-arrow-head="proj:p1->proj:p2"]');
    const hit = container?.querySelector('path[data-arrow-hit-target="proj:p1->proj:p2"]');
    const title = container?.querySelector('svg g title');
    expect(stem).not.toBeNull();
    expect(head).not.toBeNull();
    expect(hit).not.toBeNull();
    if (!stem || !head || !hit) return;

    expect(stem.getAttribute('stroke')).toBe(PROJECT_ARROW_COLOR_DARK);
    expect(stem.getAttribute('stroke-dasharray')).toBe('4 3');
    expect(stem.getAttribute('stroke-width')).toBe('2');
    expect(stem.getAttribute('data-arrow-kind')).toBe('project');
    expect(stem.getAttribute('data-read-only')).toBe('true');
    expect(head.getAttribute('fill')).toBe(PROJECT_ARROW_COLOR_DARK);
    expect(title?.textContent).toBe('Alpha Project (end) → Beta Project (start) (read-only)');
    expect(hit.getAttribute('aria-label')).toBe(
      'Project dependency: Alpha Project (end) → Beta Project (start) (read-only)',
    );

    // Clicking / Enter selects with 'project' kind
    await act(async () => {
      await Promise.resolve();
      hit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectArrow).toHaveBeenCalledWith('proj:p1', 'proj:p2', 'project');

    // Re-render as selected -> strokeWidth bumps to 2.5, Delete/Backspace remain safe no-ops
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          contentWidth={1000}
          selectedArrow={{ sourceId: 'proj:p1', targetId: 'proj:p2', kind: 'project' }}
          onSelectArrow={onSelectArrow}
          onRemoveArrow={onRemoveArrow}
        />,
      );
    });

    const selectedStem = container?.querySelector('path[data-arrow-source="proj:p1"][data-arrow-target="proj:p2"]');
    const selectedHit = container?.querySelector('path[data-arrow-hit-target="proj:p1->proj:p2"]');
    expect(selectedStem?.getAttribute('stroke-width')).toBe('2.5');
    expect(selectedHit?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      await Promise.resolve();
      selectedHit?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      selectedHit?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    });
    expect(onRemoveArrow).not.toHaveBeenCalled();

    // Light theme adapts project arrow color to --color-cross-project light token (#7c3aed)
    await act(async () => {
      document.documentElement.classList.add('light');
      await Promise.resolve();
    });
    expect(selectedStem?.getAttribute('stroke')).toBe(PROJECT_ARROW_COLOR_LIGHT);
    document.documentElement.classList.remove('light');
  });

  it('keeps issue and project edges separate when both roll up onto the same bar pair', async () => {
    const bars: BarRect[] = [
      makeBar('init:init-ops', { left: 0, right: 120, top: 40, bottom: 64 }),
      makeBar('proj:p2', { left: 300, right: 440, top: 120, bottom: 144 }),
    ];
    const edges: DependencyEdge[] = [
      {
        kind: 'issue',
        sourceId: 'init:init-ops',
        targetId: 'proj:p2',
        members: [{ sourceId: 'OPS-1', targetId: 'CORE-1' }],
        crossProject: true,
      },
      {
        kind: 'project',
        sourceId: 'init:init-ops',
        targetId: 'proj:p2',
        members: [{ sourceId: 'proj:p1', targetId: 'proj:p2' }],
        crossProject: true,
        sourceLabel: 'Operations Software',
        targetLabel: 'Shared Core',
        readOnly: true,
      },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
    });

    expect(container?.querySelectorAll('path[data-arrow-source][data-arrow-kind="issue"]')).toHaveLength(1);
    expect(container?.querySelectorAll('path[data-arrow-source][data-arrow-kind="project"]')).toHaveLength(1);
  });

  it('renders violated project dependency arrows with orange 8 4 dashed stroke and tooltip conflict counts (IT-228)', async () => {
    const bars: BarRect[] = [
      makeBar('init:init-ops', { left: 0, right: 120, top: 40, bottom: 64 }),
      makeBar('proj:p2', { left: 80, right: 240, top: 120, bottom: 144 }),
      makeBar('proj:p3', { left: 280, right: 420, top: 180, bottom: 204 }),
    ];
    const edges: DependencyEdge[] = [
      {
        kind: 'project',
        sourceId: 'init:init-ops',
        targetId: 'proj:p2',
        members: [
          { sourceId: 'proj:p1', targetId: 'proj:p2' },
          { sourceId: 'proj:p4', targetId: 'proj:p2' },
        ],
        crossProject: true,
        sourceLabel: 'Operations Software',
        targetLabel: 'Beta Project',
        readOnly: true,
      },
      {
        kind: 'project',
        sourceId: 'proj:p2',
        targetId: 'proj:p3',
        members: [{ sourceId: 'proj:p2', targetId: 'proj:p3' }],
        crossProject: true,
        sourceLabel: 'Beta Project',
        targetLabel: 'Gamma Project',
        readOnly: true,
      },
    ];
    const depViolations = new Map<string, string[]>([
      ['p2', ['p1']],
      ['p3', ['p2']],
    ]);

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          depViolations={depViolations}
          bars={bars}
          contentWidth={1000}
        />,
      );
    });

    const multiStem = container?.querySelector('path[data-arrow-source="init:init-ops"][data-arrow-target="proj:p2"]');
    const multiHead = container?.querySelector('path[data-arrow-head="init:init-ops->proj:p2"]');
    const multiHit = container?.querySelector('path[data-arrow-hit-target="init:init-ops->proj:p2"]');
    expect(multiStem?.getAttribute('stroke')).toBe('#f97316');
    expect(multiStem?.getAttribute('stroke-dasharray')).toBe('8 4');
    expect(multiHead?.getAttribute('fill')).toBe('#f97316');
    expect(multiHit?.getAttribute('aria-label')).toBe(
      'Project dependency: 2 project dependencies (1 conflict): Operations Software (end) → Beta Project (start) (read-only)',
    );

    const singleStem = container?.querySelector('path[data-arrow-source="proj:p2"][data-arrow-target="proj:p3"]');
    const singleHit = container?.querySelector('path[data-arrow-hit-target="proj:p2->proj:p3"]');
    expect(singleStem?.getAttribute('stroke')).toBe('#f97316');
    expect(singleStem?.getAttribute('stroke-dasharray')).toBe('8 4');
    expect(singleHit?.getAttribute('aria-label')).toBe(
      'Project dependency: Beta Project (end) → Gamma Project (start) (conflict) (read-only)',
    );
  });

  it('renders start->start, end->end, and start->end project arrows with correct bar edges, mirrored arrowheads, and live activeBarDrag tracking (IT-227)', async () => {
    const bars: BarRect[] = [
      makeBar('proj:p1', { left: 100, right: 240, top: 40, bottom: 64 }),
      makeBar('proj:p2', { left: 140, right: 280, top: 100, bottom: 124 }),
      makeBar('proj:p3', { left: 60, right: 120, top: 160, bottom: 184 }),
    ];
    const edges: DependencyEdge[] = [
      {
        kind: 'project',
        sourceId: 'proj:p1',
        targetId: 'proj:p2',
        fromSide: 'left',
        toSide: 'left',
        fromAnchor: 'start',
        toAnchor: 'start',
        members: [{ sourceId: 'proj:p1', targetId: 'proj:p2', violated: false }],
        crossProject: true,
        sourceLabel: 'Alpha',
        targetLabel: 'Beta',
        readOnly: true,
      },
      {
        kind: 'project',
        sourceId: 'proj:p1',
        targetId: 'proj:p2',
        fromSide: 'right',
        toSide: 'right',
        fromAnchor: 'end',
        toAnchor: 'end',
        members: [{ sourceId: 'proj:p1', targetId: 'proj:p2', violated: true }],
        crossProject: true,
        sourceLabel: 'Alpha',
        targetLabel: 'Beta',
        readOnly: true,
      },
      {
        kind: 'project',
        sourceId: 'proj:p1',
        targetId: 'proj:p3',
        fromSide: 'left',
        toSide: 'right',
        fromAnchor: 'start',
        toAnchor: 'end',
        members: [{ sourceId: 'proj:p1', targetId: 'proj:p3', violated: false }],
        crossProject: true,
        sourceLabel: 'Alpha',
        targetLabel: 'Gamma',
        readOnly: true,
      },
    ];

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows edges={edges} containerRef={{ current: chartContainer }} bars={bars} contentWidth={1000} />,
      );
    });

    const ssStem = container?.querySelector(
      'path[data-arrow-kind="project"][data-arrow-from-side="left"][data-arrow-to-side="left"]',
    );
    const eeStem = container?.querySelector(
      'path[data-arrow-kind="project"][data-arrow-from-side="right"][data-arrow-to-side="right"]',
    );
    const sfStem = container?.querySelector(
      'path[data-arrow-kind="project"][data-arrow-from-side="left"][data-arrow-to-side="right"]',
    );
    expect(ssStem?.getAttribute('d')).toMatch(/^M 100 52 /);
    expect(ssStem?.getAttribute('stroke-dasharray')).toBe('4 3');
    expect(eeStem?.getAttribute('d')).toMatch(/^M 240 52 /);
    expect(eeStem?.getAttribute('stroke')).toBe('#f97316');
    expect(eeStem?.getAttribute('stroke-dasharray')).toBe('8 4');
    const eeHead = eeStem?.nextElementSibling;
    // Right-edge entry arrowhead at target.right (280): base 290, tip 283
    expect(eeHead?.getAttribute('d')).toBe('M 290 108.5 L 283 112 L 290 115.5 Z');
    expect(sfStem?.getAttribute('d')).toMatch(/^M 100 52 /);
    const sfHead = sfStem?.nextElementSibling;
    // Right-edge entry arrowhead at p3.right (120): base 130, tip 123
    expect(sfHead?.getAttribute('d')).toBe('M 130 168.5 L 123 172 L 130 175.5 Z');

    // activeBarDrag on proj:p1 updates left-exit (start) and right-exit (end) endpoints live
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          contentWidth={1000}
          activeBarDrag={{ rowKey: 'proj:p1', id: 'proj:p1', barLeft: 130, barRight: 270 }}
        />,
      );
    });
    expect(ssStem?.getAttribute('d')).toMatch(/^M 130 52 /);
    expect(eeStem?.getAttribute('d')).toMatch(/^M 270 52 /);
    expect(sfStem?.getAttribute('d')).toMatch(/^M 130 52 /);
  });

  it('renders milestone-anchored project arrows onto milestone diamond coordinates and highlights on project hover (IT-231)', async () => {
    const bars: BarRect[] = [
      makeBar('proj:p1', { left: 100, right: 300, top: 40, bottom: 64 }),
      makeBar('proj:p2', { left: 320, right: 500, top: 100, bottom: 124 }),
    ];
    const milestoneAnchors: BarRect[] = [
      { rowKey: 'proj:p1::ms:ms-1', id: 'ms:ms-1', left: 213, right: 227, top: 45, bottom: 59, centerY: 52 },
      { rowKey: 'proj:p2::ms:ms-2', id: 'ms:ms-2', left: 393, right: 407, top: 105, bottom: 119, centerY: 112 },
    ];
    const edges: DependencyEdge[] = [
      {
        kind: 'project',
        sourceId: 'proj:p1::ms:ms-1',
        targetId: 'proj:p2::ms:ms-2',
        fromAnchor: 'milestone',
        toAnchor: 'milestone',
        members: [{ sourceId: 'proj:p1', targetId: 'proj:p2', violated: false }],
        crossProject: true,
        sourceLabel: 'Alpha · Ops Beta',
        targetLabel: 'Beta · Core GA',
        readOnly: true,
      },
      {
        kind: 'project',
        sourceId: 'proj:p1',
        targetId: 'proj:p2::ms:ms-2',
        toAnchor: 'milestone',
        members: [{ sourceId: 'proj:p1', targetId: 'proj:p2', violated: true }],
        crossProject: true,
        sourceLabel: 'Alpha',
        targetLabel: 'Beta · Core GA',
        readOnly: true,
      },
    ];

    const onRemoveArrow = vi.fn();

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          milestoneAnchors={milestoneAnchors}
          contentWidth={1000}
          hoveredTaskId="proj:p1"
        />,
      );
    });

    const stem = container?.querySelector(
      'path[data-arrow-kind="project"][data-arrow-source="proj:p1::ms:ms-1"][data-arrow-target="proj:p2::ms:ms-2"]',
    );
    const head = container?.querySelector('path[data-arrow-head="proj:p1::ms:ms-1->proj:p2::ms:ms-2"]');
    const hit = container?.querySelector('path[data-arrow-hit-target="proj:p1::ms:ms-1->proj:p2::ms:ms-2"]');
    const violatedStem = container?.querySelector(
      'path[data-arrow-kind="project"][data-arrow-source="proj:p1"][data-arrow-target="proj:p2::ms:ms-2"]',
    );
    expect(stem?.getAttribute('d')).toMatch(/^M 227 52 /);
    expect(stem?.getAttribute('stroke-dasharray')).toBe('4 3');
    expect(stem?.getAttribute('data-highlighted')).toBe('true');
    expect(violatedStem?.getAttribute('stroke')).toBe('#f97316');
    expect(violatedStem?.getAttribute('stroke-dasharray')).toBe('8 4');
    // Option A arrowhead tip sits 3px clear of diamond left edge (393 -> tip 390, base 383)
    expect(head?.getAttribute('d')).toBe('M 383 108.5 L 390 112 L 383 115.5 Z');
    expect(hit?.getAttribute('aria-label')).toBe(
      'Project dependency: Alpha · Ops Beta (milestone) → Beta · Core GA (milestone) (read-only)',
    );

    // Selecting one milestone-anchored arrow isolates selection to that arrow and ignores Delete/Backspace
    await act(async () => {
      await Promise.resolve();
      root?.render(
        <DependencyArrows
          edges={edges}
          containerRef={{ current: chartContainer }}
          bars={bars}
          milestoneAnchors={milestoneAnchors}
          contentWidth={1000}
          selectedArrow={{ sourceId: 'proj:p1::ms:ms-1', targetId: 'proj:p2::ms:ms-2', kind: 'project' }}
          onRemoveArrow={onRemoveArrow}
        />,
      );
    });
    expect(stem?.getAttribute('data-selected')).toBe('true');
    expect(violatedStem?.getAttribute('data-selected')).toBeNull();
    await act(async () => {
      await Promise.resolve();
      hit?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      hit?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    });
    expect(onRemoveArrow).not.toHaveBeenCalled();
  });
});
