import { describe, expect, it } from 'vitest';
import { makeIssueRow, makeRow, makeTask } from '@/test/factories';
import { estimateNarrowBarLabelWidth, resolveBarDrag, resolveRestBarLabel } from './barDrag';
import { parseIsoLocal } from './date';
import { createTimelineGeometry } from './timelineGeometry';

const d = (iso: string) => parseIsoLocal(iso);

describe('barDrag', () => {
  const chartStart = d('2026-05-01');
  const today = d('2026-05-10');
  const geometry = createTimelineGeometry({
    chartStart,
    totalDays: 40,
    dayWidth: 20,
    timeScale: 'day',
    fixedColsWidth: 300,
    today,
  });

  describe('resolveRestBarLabel', () => {
    it('returns Ongoing for placeholder due rows instead of daysLeft', () => {
      const ongoingProject = makeRow({
        kind: 'project',
        id: 'PROJ-1',
        rowKey: 'proj:1',
        startDate: '2026-05-01',
        due: '2026-05-08',
        isDuePlaceholder: true,
        statusType: 'started',
      });
      expect(resolveRestBarLabel(ongoingProject, today)).toBe('Ongoing');
    });

    it('covers Done (item title), parent progress, overdue, and remaining days', () => {
      expect(
        resolveRestBarLabel(
          makeIssueRow(makeTask({ title: 'Ship telemetry', statusType: 'completed', due: '2026-05-05' })),
          today,
        ),
      ).toBe('Ship telemetry');

      expect(
        resolveRestBarLabel(
          makeIssueRow(makeTask({ due: '2026-05-15' }), { totalChildren: 4, completedChildren: 2 }),
          today,
        ),
      ).toBe('2/4');

      expect(resolveRestBarLabel(makeIssueRow(makeTask({ due: '2026-05-07' })), today)).toBe('3d late');

      expect(resolveRestBarLabel(makeIssueRow(makeTask({ due: '2026-05-14' })), today)).toBe('4d');
    });

    it('estimates narrow label pill width with a 24px floor', () => {
      expect(estimateNarrowBarLabelWidth('1d')).toBeGreaterThanOrEqual(24);
      expect(estimateNarrowBarLabelWidth('Ongoing')).toBe(Math.max(24, 7 * 6.5 + 14));
    });
  });

  describe('resolveBarDrag', () => {
    const issue = makeIssueRow(
      makeTask({
        id: 'ENG-1',
        startDate: '2026-05-04',
        due: '2026-05-05', // 2 days = 40px -> narrow (< 48px)
      }),
    );

    it('computes resting rect, narrow flag, and label consistently', () => {
      const res = resolveBarDrag({ row: issue, geometry, today });
      expect(res.left).toBe(3 * 20);
      expect(res.width).toBe(2 * 20);
      expect(res.visualWidth).toBe(40);
      expect(res.visualRight).toBe(100);
      expect(res.isNarrow).toBe(true);
      expect(res.label).toBe('5d late');
    });

    it('computes due-edge drag preview and clamps shrinking past startDate', () => {
      const extended = resolveBarDrag({
        row: issue,
        geometry,
        today,
        dragDelta: 40, // +2 days -> May 7
        mode: 'due',
      });
      expect(extended.width).toBe(80);
      expect(extended.label).toBe('May 7');

      const shrunkPastStart = resolveBarDrag({
        row: issue,
        geometry,
        today,
        dragDelta: -100,
        mode: 'due',
      });
      expect(shrunkPastStart.width).toBe(20);
      expect(shrunkPastStart.label).toBe('May 4');
    });

    it('computes whole-bar move preserving workdays, clamping at chartStart, and handling sub-day/project/unscheduled cases', () => {
      const moved = resolveBarDrag({
        row: issue,
        geometry,
        today,
        moveDelta: 40, // +2 days (May 4-5 Mon-Tue -> May 6-7 Wed-Thu)
        mode: 'move',
      });
      expect(moved.left).toBe(5 * 20);
      expect(moved.width).toBe(40);
      expect(moved.label).toBe('May 6 → May 7 (2d)');

      // Moving left past chartStart (May 1) clamps left to 0 and trims width to remaining visible days
      // May 4..7 (4 workdays) moved -5d lands on Apr 29..May 4 (skipping May 2-3 weekend); May 1..4 visible = 4 days = 80px
      const clampedLeft = resolveBarDrag({
        row: makeIssueRow(makeTask({ id: 'ENG-2', startDate: '2026-05-04', due: '2026-05-07' })),
        geometry,
        today,
        moveDelta: -100,
        mode: 'move',
      });
      expect(clampedLeft.left).toBe(0);
      expect(clampedLeft.width).toBe(80);
      expect(clampedLeft.label).toBe('Apr 29 → May 4 (4d)');

      // Sub-day move (moveDays === 0) shifts smoothly without altering resting label
      const subDay = resolveBarDrag({ row: issue, geometry, today, moveDelta: 4, mode: 'move' });
      expect(subDay.left).toBe(3 * 20 + 4);
      expect(subDay.label).toBe('5d late');

      // Project/initiative rows use calendar-day move label without workday suffix
      const projectRow = makeRow({
        kind: 'project',
        id: 'PROJ-1',
        rowKey: 'proj:1',
        startDate: '2026-05-04',
        due: '2026-05-06',
      });
      const movedProject = resolveBarDrag({ row: projectRow, geometry, today, moveDelta: 40, mode: 'move' });
      expect(movedProject.label).toBe('May 6 → May 8');

      // Start-edge drag clamps right edge at dueDate
      const startClamped = resolveBarDrag({
        row: makeIssueRow(makeTask({ id: 'ENG-3', startDate: '2026-05-04', due: '2026-05-07' })),
        geometry,
        today,
        startDragDelta: 200,
        mode: 'start',
      });
      expect(startClamped.left).toBe(6 * 20); // May 7
      expect(startClamped.width).toBe(20);
      expect(startClamped.label).toBe('May 7');

      // Unscheduled row returns zero rect and empty label
      const unscheduled = resolveBarDrag({ row: makeRow({ due: '' }), geometry, today });
      expect(unscheduled).toEqual({ left: 0, width: 0, visualWidth: 0, visualRight: 0, isNarrow: false, label: '' });
    });
  });
});
