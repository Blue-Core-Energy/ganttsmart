import { expect, test } from '@playwright/test';
import {
  blockFonts,
  bootApp,
  createScheduleMock,
  gqlIssue,
  gqlProject,
  isoOffsetDays,
  mockLinearGraphql,
  startTagOffsetDays,
  trackErrors,
} from './helpers/index.js';

let defaultScheduleMock = createScheduleMock();

test.describe('GanttSmart GCP app', () => {
  test.beforeEach(async ({ page }) => {
    defaultScheduleMock = createScheduleMock();
    await blockFonts(page);
  });

  test('keeps frozen cells opaque on completed rows and renders pinned milestone row with diamond interactions', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await bootApp(page);

    let updatedMilestoneTargetDate: string | null = null;

    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projectMilestoneUpdate: ({ variables }) => {
          updatedMilestoneTargetDate = typeof variables['targetDate'] === 'string' ? variables['targetDate'] : null;
          return { projectMilestoneUpdate: { success: true } };
        },
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            targetDate: isoOffsetDays(90),
            milestones: [
              {
                id: 'ms-1',
                name: 'Beta Release',
                description: 'Initial milestone',
                targetDate: isoOffsetDays(5),
                sortOrder: 1,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-02T00:00:00Z',
              },
              {
                id: 'ms-2',
                name: 'RC1',
                description: 'Release Candidate 1',
                targetDate: isoOffsetDays(6),
                sortOrder: 2,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-02T00:00:00Z',
              },
            ],
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Design valve manifold',
                description: `${startTagOffsetDays(-2)}\nManifold details`,
                dueDate: isoOffsetDays(30),
              }),
              ...Array.from({ length: 24 }, (_, idx) =>
                gqlIssue({
                  id: `uuid-extra-${idx + 1}`,
                  identifier: `ENG-${102 + idx}`,
                  title: `Extra task ${idx + 1}`,
                  description: `${startTagOffsetDays(-2)}\nDetails`,
                  dueDate: isoOffsetDays(32 + idx),
                }),
              ),
            ],
            doneIssues: [
              gqlIssue({
                id: 'uuid-done-1',
                identifier: 'ENG-100',
                title: 'Finalize CAD model',
                description: `${startTagOffsetDays(-8)}\nCAD completed`,
                dueDate: isoOffsetDays(20),
                priority: 1,
                state: { name: 'Done', type: 'completed' },
                completedAt: '2026-01-05T12:00:00Z',
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        workflowStates: () => ({
          workflowStates: {
            nodes: [
              { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
              { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
            ],
          },
        }),
      },
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-100"]')).toBeVisible();

    const doneRow = page.locator('tr[data-task-id="ENG-100"]');
    await expect(doneRow).toHaveAttribute('data-task-done', 'true');
    const doneTaskCell = doneRow.locator('td[data-column-key="task"]');

    // Milestones render only inside the pinned top row, never on task rows
    const milestoneRow = page.locator('tr[data-milestone-row]');
    await expect(milestoneRow).toHaveCount(1);
    await expect(page.locator('tr[data-task-id] [data-milestone-diamond]')).toHaveCount(0);
    await expect(milestoneRow.locator('[data-milestone-diamond]')).toHaveCount(2);

    // Left frozen columns: expandable "Milestones" + count badge in task column, other columns blank
    const milestoneTaskCell = milestoneRow.locator('td[data-column-key="task"]');
    await expect(milestoneTaskCell).toContainText('Milestones');
    await expect(milestoneRow.getByTestId('milestones-count')).toHaveText('2');
    await expect(milestoneRow.locator('button[data-collapse-toggle="__milestones__"]')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    const milestoneIdCell = milestoneRow.locator('td[data-column-key="id"]');
    expect((await milestoneIdCell.innerText()).trim()).toBe('');
    const milestoneDueCell = milestoneRow.locator('td[data-column-key="due"]');
    expect((await milestoneDueCell.innerText()).trim()).toBe('');

    // Milestone diamonds and labels on target dates
    const milestoneDiamond = page.locator('[data-milestone-diamond="ms-1"]');
    const milestoneDiamond2 = page.locator('[data-milestone-diamond="ms-2"]');
    await expect(milestoneDiamond).toBeVisible();
    await expect(milestoneDiamond2).toBeVisible();
    await expect(milestoneRow.getByText('Beta Release')).toBeVisible();
    await expect(milestoneRow.getByText('RC1')).toBeVisible();

    // Two nearby milestones stagger across two compact sub-row lanes (different Y coordinates)
    const d1InitialBox = await milestoneDiamond.boundingBox();
    const d2InitialBox = await milestoneDiamond2.boundingBox();
    expect(d1InitialBox).not.toBeNull();
    expect(d2InitialBox).not.toBeNull();
    if (!d1InitialBox || !d2InitialBox) return;
    expect(Math.abs(d2InitialBox.y - d1InitialBox.y)).toBeGreaterThan(15);

    // The row must not create a stacking context: opacity is applied to cell contents and the bar itself, never the row, cells, or timeline wrapper
    await page.mouse.move(0, 0);
    const opacities = await doneRow.evaluate((row) => {
      const cell = row.querySelector('td[data-column-key="task"]') as HTMLElement;
      const chart = row.lastElementChild as HTMLElement;
      const bar = chart.querySelector('[data-task-bar]') as HTMLElement;
      return {
        row: getComputedStyle(row).opacity,
        cell: getComputedStyle(cell).opacity,
        cellContent: getComputedStyle(cell.firstElementChild as HTMLElement).opacity,
        chartWrapper: getComputedStyle(chart.firstElementChild as HTMLElement).opacity,
        barOpacity: getComputedStyle(bar).opacity,
      };
    });
    expect(opacities.row).toBe('1');
    expect(opacities.cell).toBe('1');
    expect(Number(opacities.cellContent)).toBeCloseTo(0.65, 2);
    expect(opacities.chartWrapper).toBe('1');
    expect(opacities.barOpacity).toBe('1');

    // Hovering restores full contrast on the contents
    await doneTaskCell.hover();
    await expect
      .poll(async () => doneTaskCell.evaluate((el) => getComputedStyle(el.firstElementChild as HTMLElement).opacity))
      .toBe('1');

    // Vertical pinning: milestone row's sticky <td> cells stay pinned directly below the header while scrolling schedule
    const scrollContainer = page.locator('#gantt-export-target');
    const canScroll = await scrollContainer.evaluate((el) => el.scrollHeight > el.clientHeight);
    expect(canScroll).toBe(true);

    const theadTaskHeader = page.locator('#gantt-export-target thead th[data-column-key="task"]');
    const theadHeaderBox = await theadTaskHeader.boundingBox();
    expect(theadHeaderBox).not.toBeNull();
    if (!theadHeaderBox) return;
    const theadBottom = theadHeaderBox.y + theadHeaderBox.height;
    const milestoneTimelineCell = milestoneRow.locator('td').last();
    expect(Math.abs(((await milestoneTaskCell.boundingBox())?.y ?? -999) - theadBottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(((await milestoneTimelineCell.boundingBox())?.y ?? -999) - theadBottom)).toBeLessThanOrEqual(1);

    await scrollContainer.evaluate((el) => {
      el.scrollTop += 150;
    });
    expect(await scrollContainer.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect(Math.abs(((await milestoneTaskCell.boundingBox())?.y ?? -999) - theadBottom)).toBeLessThanOrEqual(1);
    expect(Math.abs(((await milestoneTimelineCell.boundingBox())?.y ?? -999) - theadBottom)).toBeLessThanOrEqual(1);

    await scrollContainer.evaluate((el) => {
      el.scrollTop = 0;
    });

    // Horizontal pinning: scroll horizontally until diamond sits under the frozen due column
    const cellBox = await milestoneDueCell.boundingBox();
    const diamondBox = await milestoneDiamond.boundingBox();
    expect(cellBox).not.toBeNull();
    expect(diamondBox).not.toBeNull();
    if (!cellBox || !diamondBox) return;
    const targetX = cellBox.x + cellBox.width / 2;
    await scrollContainer.evaluate((el, delta) => {
      el.scrollLeft += delta;
    }, diamondBox.x - targetX);
    await expect
      .poll(async () => Math.round((await milestoneDiamond.boundingBox())?.x ?? -999))
      .toBeCloseTo(Math.round(targetX), -1);

    // Hit-testing respects paint order: frozen column sits above the scrolling diamond
    const hit = await page.evaluate(() => {
      const diamondEl = document.querySelector('[data-milestone-diamond="ms-1"]') as HTMLElement;
      const cell = document.querySelector('tr[data-milestone-row] td[data-column-key="due"]') as HTMLElement;
      const diamondRect = diamondEl.getBoundingClientRect();
      const cellRect = cell.getBoundingClientRect();
      const x = diamondRect.left + diamondRect.width / 2;
      const y = diamondRect.top + diamondRect.height / 2;
      const top = document.elementFromPoint(x, y);
      return {
        diamondInsideCellBounds: x > cellRect.left && x < cellRect.right,
        yInsideCell: y > cellRect.top && y < cellRect.bottom,
        topIsDiamond: top === diamondEl || diamondEl.contains(top),
        topInCell: Boolean(top && cell.contains(top)),
      };
    });
    expect(hit.diamondInsideCellBounds).toBe(true);
    expect(hit.yInsideCell).toBe(true);
    expect(hit.topIsDiamond).toBe(false);
    expect(hit.topInCell).toBe(true);

    // Scroll back and click diamond to open milestone panel
    await scrollContainer.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await milestoneDiamond.click();
    await expect(page.getByText('Beta Release').first()).toBeVisible();
    await expect(page.getByText('Initial milestone')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Initial milestone')).toHaveCount(0);

    // Drag diamond horizontally to reschedule (drag left to stay well inside 1280px viewport)
    const dBox = await milestoneDiamond.boundingBox();
    expect(dBox).not.toBeNull();
    if (!dBox) return;
    await page.mouse.move(dBox.x + dBox.width / 2, dBox.y + dBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(dBox.x + dBox.width / 2 - 112, dBox.y + dBox.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => updatedMilestoneTargetDate).not.toBeNull();

    expect(errors).toEqual([]);
  });

  test('always renders the pinned Milestones row even when project has no dated milestones', async ({ page }) => {
    const errors = trackErrors(page);
    await bootApp(page, { selectedProject: 'proj-empty-ms' });

    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-empty-ms', name: 'No Milestones Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'No Milestones Project',
            startDate: isoOffsetDays(-5),
            targetDate: isoOffsetDays(30),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-201',
                title: 'Build prototype',
                description: startTagOffsetDays(-2),
                dueDate: isoOffsetDays(10),
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-2', name: 'In Progress', type: 'started', position: 1 }] },
        }),
      },
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-201"]')).toBeVisible();

    const milestoneRow = page.locator('tr[data-milestone-row]');
    await expect(milestoneRow).toHaveCount(1);
    await expect(milestoneRow.locator('td[data-column-key="task"]')).toContainText('Milestones');
    await expect(page.locator('[data-milestone-diamond]')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('expands MILESTONES sub-rows, shows derived dates & conflict warnings, assigns projectMilestoneId with undo, schedules undated milestones, and gates milestone arrows', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await bootApp(page, {
      selectedProject: 'proj-derived-ms',
      columns: ['id', 'task', 'due', 'blockedBy', 'progress'],
    });

    let scheduledMilestoneUpdate: { id: string; targetDate: string | null } | null = null;
    const issueMilestoneUpdates: Array<{ id: string; projectMilestoneId: string | null }> = [];
    const derivedDate = isoOffsetDays(12);
    const scheduleTargetDate = isoOffsetDays(20);
    const conflictTargetDate = isoOffsetDays(5);

    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projectMilestoneUpdate: ({ variables }) => {
          scheduledMilestoneUpdate = {
            id: typeof variables['id'] === 'string' ? variables['id'] : '',
            targetDate: typeof variables['targetDate'] === 'string' ? variables['targetDate'] : null,
          };
          return { projectMilestoneUpdate: { success: true } };
        },
        issueUpdate: ({ variables }) => {
          issueMilestoneUpdates.push({
            id: typeof variables['id'] === 'string' ? variables['id'] : '',
            projectMilestoneId:
              typeof variables['projectMilestoneId'] === 'string' ? variables['projectMilestoneId'] : null,
          });
          return { issueUpdate: { success: true } };
        },
        projects: () => ({ projects: { nodes: [{ id: 'proj-derived-ms', name: 'Derived Milestones Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Derived Milestones Project',
            startDate: isoOffsetDays(-5),
            targetDate: isoOffsetDays(40),
            milestones: [
              {
                id: 'ms-derived',
                name: 'Derived Release',
                description: null,
                targetDate: null,
                sortOrder: 1,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-01T00:00:00Z',
              },
              {
                id: 'ms-unassigned',
                name: 'Unassigned Milestone',
                description: null,
                targetDate: null,
                sortOrder: 2,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-01T00:00:00Z',
              },
              {
                id: 'ms-conflict',
                name: 'Tight Cutoff',
                description: null,
                targetDate: conflictTargetDate,
                sortOrder: 3,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-01T00:00:00Z',
              },
            ],
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-301',
                title: 'Build feature',
                description: startTagOffsetDays(0),
                dueDate: derivedDate,
                projectMilestone: { id: 'ms-derived' },
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-302',
                title: 'Late integration test',
                description: startTagOffsetDays(1),
                dueDate: isoOffsetDays(15),
                projectMilestone: { id: 'ms-conflict' },
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-2', name: 'In Progress', type: 'started', position: 1 }] },
        }),
      },
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-301"]')).toBeVisible();

    // Derived milestone sits on the pinned row with implicit attribute; count shows 2/3
    const milestoneRow = page.locator('tr[data-milestone-row]');
    await expect(milestoneRow.getByTestId('milestones-count')).toHaveText('2/3');
    const derivedDiamond = page.locator('[data-milestone-diamond="ms-derived"]');
    await expect(derivedDiamond).toBeVisible();
    await expect(derivedDiamond).toHaveAttribute('data-milestone-implicit', 'true');
    await expect(derivedDiamond).toHaveAttribute('title', new RegExp(`~${derivedDate}`));

    // Top Unscheduled drawer is completely gone; milestone sub-rows & milestone arrows are hidden while collapsed
    await expect(page.getByTestId('unscheduled-section')).toHaveCount(0);
    await expect(page.locator('tr[data-milestone-subrow]')).toHaveCount(0);
    await expect(page.locator('path[data-arrow-kind="milestone"]')).toHaveCount(0);

    // Expand MILESTONES row -> summary bar suppresses diamonds while expanded
    const msToggle = milestoneRow.locator('button[data-collapse-toggle="__milestones__"]');
    await msToggle.click();
    await expect(msToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(milestoneRow.locator('[data-milestone-diamond]')).toHaveCount(0);

    // All 3 milestones render as inline sub-rows directly under MILESTONES
    const subDerived = page.locator('tr[data-milestone-subrow="ms-derived"]');
    const subUnassigned = page.locator('tr[data-milestone-subrow="ms-unassigned"]');
    const subConflict = page.locator('tr[data-milestone-subrow="ms-conflict"]');
    await expect(subDerived).toBeVisible();
    await expect(subUnassigned).toBeVisible();
    await expect(subConflict).toBeVisible();

    // MS badge, assigned issues, conflict warning icon, and subtle milestone arrows
    await expect(subDerived.locator('td[data-column-key="id"]')).toHaveText('MS');
    await expect(subDerived.locator('[data-milestone-assigned-cell="ms-derived"]')).toContainText('ENG-301');
    await expect(subDerived.locator('td[data-column-key="progress"]')).toContainText('0/1');
    await expect(subConflict.locator('[data-milestone-conflict="ms-conflict"]')).toBeVisible();
    await expect(page.locator('path[data-arrow-kind="milestone"][data-arrow-source="ENG-301"]')).toHaveCount(1);
    await expect(page.locator('circle[data-milestone-arrow-terminus="ENG-301->ms:ms-derived"]')).toHaveCount(1);

    // Inline schedule the unassigned milestone via its Due cell SingleDatePicker
    await subUnassigned.locator('button[data-due-cell="ms-unassigned"]').click();
    const duePopover = page.locator('[data-popover="due-date"][data-popover-task="ms-unassigned"]');
    await expect(duePopover).toBeVisible();
    await expect(duePopover.locator('[data-day]').first()).toBeVisible();
    const targetDayBtn = duePopover.locator(`[data-day="${scheduleTargetDate}"] button`);
    if ((await targetDayBtn.count()) === 0) {
      await duePopover.getByRole('button', { name: /next month/i }).click();
    }
    await targetDayBtn.click();

    await expect
      .poll(() => scheduledMilestoneUpdate)
      .toEqual({
        id: 'ms-unassigned',
        targetDate: scheduleTargetDate,
      });
    await expect(milestoneRow.locator('[data-milestone-diamond]')).toHaveCount(0);
    await expect(page.locator('[data-milestone-subrow-diamond="ms-unassigned"]')).toBeVisible();
    await expect(milestoneRow.getByTestId('milestones-count')).toHaveText('3');

    // Assign ENG-301 to ms-unassigned via the Blocked by "Assigned Issues" popover, then Undo
    await subUnassigned.locator('[data-milestone-assigned-cell="ms-unassigned"] button').click();
    const assignPopover = page.locator('[data-popover="milestone-issues"][data-popover-milestone="ms-unassigned"]');
    await expect(assignPopover).toBeVisible();
    await assignPopover.getByRole('option', { name: /ENG-301/ }).click();
    await expect
      .poll(() => issueMilestoneUpdates.at(-1))
      .toEqual({ id: 'uuid-1', projectMilestoneId: 'ms-unassigned' });
    await page.keyboard.press('Escape');
    await expect(assignPopover).toHaveCount(0);
    await expect(subUnassigned.locator('[data-milestone-assigned-cell="ms-unassigned"]')).toContainText('ENG-301');
    await expect(page.getByText(/Milestone →/)).toBeVisible();

    // Undo via Ctrl/Cmd+Z reverts projectMilestoneId back to ms-derived
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect.poll(() => issueMilestoneUpdates.at(-1)).toEqual({ id: 'uuid-1', projectMilestoneId: 'ms-derived' });
    await expect(subDerived.locator('[data-milestone-assigned-cell="ms-derived"]')).toContainText('ENG-301');

    // Collapse MILESTONES -> sub-rows and milestone arrows are suppressed cleanly, summary bar diamonds return
    await msToggle.click();
    await expect(msToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('tr[data-milestone-subrow]')).toHaveCount(0);
    await expect(page.locator('path[data-arrow-kind="milestone"]')).toHaveCount(0);
    await expect(milestoneRow.locator('[data-milestone-diamond="ms-unassigned"]')).toBeVisible();

    expect(errors).toEqual([]);
  });
});
