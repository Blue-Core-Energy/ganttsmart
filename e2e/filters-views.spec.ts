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

  test('renders Gantt chart, filters tasks, switches time scale, opens detail panel, and toggles theme', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        viewer: () => ({ viewer: { id: 'usr-1', name: 'Andrew Phillips' } }),
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            targetDate: isoOffsetDays(20),
            milestones: [
              {
                id: 'ms-1',
                name: 'Beta Release',
                description: 'Initial milestone',
                targetDate: isoOffsetDays(10),
                sortOrder: 1,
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
                dueDate: isoOffsetDays(5),
                projectMilestone: { id: 'ms-1' },
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-102',
                title: 'Pressure test rig',
                description: `${startTagOffsetDays(1)}\nTest details`,
                dueDate: isoOffsetDays(9),
                priority: 3,
                state: { name: 'Todo', type: 'unstarted' },
                assignee: { name: 'Nate Jones' },
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'ENG-101',
                relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'ENG-102' } }] },
                children: { nodes: [] },
              },
              {
                id: 'uuid-2',
                identifier: 'ENG-102',
                relations: { nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'ENG-101' } }] },
                children: { nodes: [] },
              },
            ],
          },
        }),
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

    await page.goto('/app');

    // Gantt chart renders both tasks and project header
    await expect(page.getByText('Demo Project').first()).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();

    // Account avatar matches the assignee avatar for the signed-in user
    const accountButton = page.getByTitle('Account');
    const accountAvatar = accountButton.locator('[data-avatar]');
    const tableAvatar = page.locator('[data-assignee-cell="ENG-101"] [data-avatar]').first();

    await expect(accountAvatar).toContainText('AP');
    await expect(tableAvatar).toContainText('AP');

    const accountBg = await accountAvatar.evaluate((el) => window.getComputedStyle(el).backgroundColor);
    const tableBg = await tableAvatar.evaluate((el) => window.getComputedStyle(el).backgroundColor);
    expect(accountBg).toBe(tableBg);

    // Account menu nests export options under a single Export item
    await accountButton.click();
    const exportButton = page.getByRole('button', { name: 'Export', exact: true });
    await expect(exportButton).toBeVisible();
    await expect(exportButton).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('group', { name: 'Export options' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Disconnect Linear' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out of GanttSmart', exact: true })).toBeVisible();
    await expect(page.getByText('Signs out of GanttSmart only, not Google.')).toHaveCount(0);

    // Opening Export expands the inline submenu with role="group"
    await exportButton.click();
    await expect(exportButton).toHaveAttribute('aria-expanded', 'true');
    const exportGroup = page.getByRole('group', { name: 'Export options' });
    await expect(exportGroup).toBeVisible();
    await expect(exportGroup.getByRole('button', { name: 'Export as PNG' })).toBeVisible();
    await expect(exportGroup.getByRole('button', { name: 'Export as PDF' })).toBeVisible();
    await expect(exportGroup.getByRole('button', { name: 'Print' })).toBeVisible();

    // Assert inline placement: submenu renders directly below Export disclosure button
    const exportBtnBox = await exportButton.boundingBox();
    const submenuBox = await exportGroup.boundingBox();
    expect(exportBtnBox).not.toBeNull();
    expect(submenuBox).not.toBeNull();
    if (!exportBtnBox || !submenuBox) return;
    expect(submenuBox.y).toBeGreaterThanOrEqual(exportBtnBox.y + exportBtnBox.height - 1);

    // Keyboard Escape closes only the Export submenu and returns focus to Export
    await page.keyboard.press('Escape');
    await expect(exportButton).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('group', { name: 'Export options' })).toHaveCount(0);
    await expect(exportButton).toBeFocused();
    await expect(page.getByRole('button', { name: 'Disconnect Linear' })).toBeVisible();

    // Pressing Escape again closes the account menu and returns focus to Account button
    await page.keyboard.press('Escape');
    await expect(exportButton).toHaveCount(0);
    await expect(accountButton).toBeFocused();

    // Search lives behind a magnifying glass toggle in the Issue column header and filters task bars (IT-280)
    const taskHeader = page.locator('th[data-column-key="task"]');
    const searchToggle = taskHeader.getByTestId('search-toggle');
    await expect(searchToggle).toBeVisible();
    await expect(taskHeader.locator('[data-search-input="true"]')).toHaveCount(0);
    await searchToggle.click();
    const search = taskHeader.getByRole('searchbox', { name: 'Search tasks…' });
    await expect(search).toBeFocused();
    await expect(page.getByTestId('filter-bar').locator('input')).toHaveCount(0);
    await search.fill('manifold');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toHaveCount(0);
    await taskHeader.getByRole('button', { name: 'Clear search' }).click();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();

    // Pressing Escape inside the header search input clears, collapses, and restores focus to the toggle
    await search.fill('rig');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toHaveCount(0);
    await search.press('Escape');
    await expect(taskHeader.locator('[data-search-input="true"]')).toHaveCount(0);
    await expect(searchToggle).toBeFocused();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();

    // Assignee filtering lives directly in the Assignee column header
    const assigneeFilterBtn = page.getByTestId('column-filter-assignee');
    await assigneeFilterBtn.click();
    const assigneeDialog = page.getByRole('dialog', { name: 'Filter by assignee' });
    await expect(assigneeDialog).toBeVisible();

    await page.getByRole('option', { name: /Nate Jones/ }).click();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toHaveCount(0);
    await expect(page.locator('th[data-column-key="assignee"]')).toHaveAttribute('data-filter-active', 'true');

    // Active chips row displays the active filter and "Clear all" clears it
    const clearAll = page.getByRole('button', { name: 'Clear all' });
    await expect(clearAll).toBeVisible();
    await clearAll.click({ timeout: 5000 });
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('th[data-column-key="assignee"]')).not.toHaveAttribute('data-filter-active', 'true');

    // Reopen and verify Escape returns focus to the trigger and closes the popover
    await assigneeFilterBtn.click();
    await expect(page.getByRole('dialog', { name: 'Filter by assignee' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Filter by assignee' })).toHaveCount(0);
    await expect(assigneeFilterBtn).toBeFocused();

    // Header has no time-scale or zoom buttons; keyboard + / - still zooms
    await expect(page.getByRole('button', { name: 'week', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'day', exact: true })).toHaveCount(0);
    await expect(page.locator('button[title^="Zoom "]')).toHaveCount(0);
    const barBeforeKeyZoom = (await page.locator('[data-task-bar="ENG-101"]').boundingBox())?.width ?? 0;
    expect(barBeforeKeyZoom).toBeGreaterThan(0);
    await page.keyboard.press('+');
    const barAfterKeyZoom = (await page.locator('[data-task-bar="ENG-101"]').boundingBox())?.width ?? 0;
    expect(barAfterKeyZoom).toBeGreaterThan(barBeforeKeyZoom);
    await page.keyboard.press('-');
    expect((await page.locator('[data-task-bar="ENG-101"]').boundingBox())?.width).toBeCloseTo(barBeforeKeyZoom, 0);

    // Clicking a task bar opens DetailPanel and Escape closes it
    await page.locator('[data-task-bar="ENG-101"]').click();
    await expect(page.getByText('Manifold details')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Manifold details')).toHaveCount(0);

    // Theme toggle flips dark/light class on <html>, and the inline colours follow it
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
    const chartColours = async () => {
      await page.locator('[data-task-bar="ENG-101"]').click();
      const badge = page.locator('[data-priority-badge]');
      await expect(badge).toBeVisible();
      const colours = {
        bar: await page.locator('[data-task-bar="ENG-102"]').evaluate((el) => getComputedStyle(el).backgroundImage),
        priority: await badge.evaluate((el) => getComputedStyle(el).color),
      };
      await page.keyboard.press('Escape');
      await expect(badge).toHaveCount(0);
      return colours;
    };
    const darkColours = await chartColours();
    await page.getByTitle('Account').click();
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Light' }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    const lightColours = await chartColours();
    expect(darkColours.priority).toBe('rgb(249, 115, 22)'); // --color-high, dark theme
    expect(lightColours.priority).toBe('rgb(194, 65, 12)'); // --color-high, light theme
    expect(lightColours.bar).not.toBe(darkColours.bar);

    expect(errors).toEqual([]);
  });

  test('ignores duplicate and canceled issues across schedule, unscheduled list, stats, filters, and dependencies', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Design valve manifold',
                description: `${startTagOffsetDays(-2)}\nManifold details`,
                dueDate: isoOffsetDays(5),
                canceledAt: null,
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-102',
                title: 'Pressure test rig',
                description: `${startTagOffsetDays(1)}\nTest details`,
                dueDate: isoOffsetDays(9),
                priority: 3,
                state: { name: 'Todo', type: 'unstarted' },
                canceledAt: null,
                assignee: { name: 'Nate Jones' },
              }),
              gqlIssue({
                id: 'uuid-3',
                identifier: 'ENG-103',
                title: 'Duplicate valve manifold',
                description: 'Should be hidden',
                dueDate: isoOffsetDays(6),
                state: { name: 'Duplicate', type: 'duplicate' },
                canceledAt: '2026-01-02T00:00:00Z',
                assignee: { name: 'Ghost User' },
              }),
              gqlIssue({
                id: 'uuid-4',
                identifier: 'ENG-104',
                title: 'Canceled rig build',
                description: 'Should also be hidden',
                dueDate: isoOffsetDays(7),
                priority: 3,
                state: { name: 'Rejected', type: 'canceled' },
                canceledAt: '2026-01-03T00:00:00Z',
                assignee: { name: 'Ghost User' },
              }),
              gqlIssue({
                id: 'uuid-5',
                identifier: 'ENG-105',
                title: 'Unscheduled duplicate task',
                priority: 4,
                state: { name: 'Duplicate', type: 'backlog' },
                canceledAt: null,
                assignee: { name: 'Nate Jones' },
              }),
              gqlIssue({
                id: 'uuid-6',
                identifier: 'ENG-106',
                title: 'Unscheduled active task',
                priority: 4,
                state: { name: 'Backlog', type: 'backlog' },
                canceledAt: null,
                assignee: { name: 'Nate Jones' },
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'ENG-101',
                relations: {
                  nodes: [
                    { type: 'blocks', relatedIssue: { identifier: 'ENG-102' } },
                    {
                      type: 'blocks',
                      relatedIssue: {
                        identifier: 'ENG-103',
                        canceledAt: '2026-01-02T00:00:00Z',
                        state: { name: 'Duplicate', type: 'duplicate' },
                      },
                    },
                  ],
                },
                children: {
                  nodes: [
                    {
                      id: 'c1',
                      completedAt: '2026-01-03T00:00:00Z',
                      canceledAt: null,
                      state: { name: 'Done', type: 'completed' },
                    },
                    { id: 'c2', completedAt: null, canceledAt: null, state: { name: 'Todo', type: 'unstarted' } },
                    {
                      id: 'c3',
                      completedAt: null,
                      canceledAt: '2026-01-02T00:00:00Z',
                      state: { name: 'Duplicate', type: 'duplicate' },
                    },
                  ],
                },
              },
              {
                id: 'uuid-2',
                identifier: 'ENG-102',
                relations: { nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'ENG-101' } }] },
                children: { nodes: [] },
              },
              {
                id: 'uuid-6',
                identifier: 'ENG-106',
                relations: { nodes: [] },
                children: { nodes: [] },
              },
            ],
          },
        }),
        workflowStates: () => ({
          workflowStates: {
            nodes: [
              { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
              { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
              { id: 'st-4', name: 'Duplicate', type: 'duplicate', position: 3 },
            ],
          },
        }),
      },
    });

    await page.goto('/app');

    // Only active scheduled tasks render on the chart
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-103"]')).toHaveCount(0);
    await expect(page.locator('[data-task-bar="ENG-104"]')).toHaveCount(0);
    await expect(page.getByText('Duplicate valve manifold')).toHaveCount(0);
    await expect(page.getByText('Canceled rig build')).toHaveCount(0);

    // Active unscheduled issue renders inline in the schedule table with blank timeline cell; duplicate is hidden
    await expect(page.getByTestId('unscheduled-section')).toHaveCount(0);
    await expect(page.locator('tr[data-task-id="ENG-106"]')).toBeVisible();
    await expect(page.getByText('Unscheduled active task')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-106"]')).toHaveCount(0);
    await expect(page.getByText('Unscheduled duplicate task')).toHaveCount(0);

    // Escape inside an inline unscheduled row's due-date picker does not clear header search
    const taskHeader = page.locator('th[data-column-key="task"]');
    await taskHeader.getByTestId('search-toggle').click();
    const headerSearch = taskHeader.getByRole('searchbox', { name: 'Search tasks…' });
    await headerSearch.fill('ENG-10');
    const unschedDateTrigger = page.locator('tr[data-task-id="ENG-106"] button[data-due-cell="ENG-106"]');
    await unschedDateTrigger.click();
    await expect(page.getByRole('dialog', { name: 'Due date for ENG-106' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Due date for ENG-106' })).toHaveCount(0);
    await expect(headerSearch).toHaveValue('ENG-10');
    await taskHeader.getByRole('button', { name: 'Clear search' }).click();
    await expect(headerSearch).toHaveValue('');

    // Status filter, inside the Status column header, excludes Duplicate / Rejected
    const statusFilterTrigger = page.getByTestId('column-filter-status');
    await statusFilterTrigger.click();
    const statusDialog = page.getByRole('dialog', { name: 'Filter by status' });
    await expect(statusDialog).toBeVisible();
    await expect(page.getByRole('option', { name: 'In Progress', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Todo', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Duplicate', exact: true })).toHaveCount(0);
    await expect(page.getByRole('option', { name: 'Rejected', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(statusDialog).toHaveCount(0);

    // DetailPanel excludes dependencies to ignored duplicate issues and excludes duplicate sub-issues
    await page.locator('[data-task-bar="ENG-101"]').click();
    await expect(page.getByText('Blocks ENG-102', { exact: true })).toBeVisible();
    await expect(page.getByText('Blocks ENG-103')).toHaveCount(0);
    await expect(page.getByText('1/2 (50%)')).toBeVisible();
    await page.keyboard.press('Escape');

    expect(errors).toEqual([]);
  });

  test('renders unscheduled items inline with blank timeline grid and schedules in place when no scheduled issues exist', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    let updatedDue: { id: string; dueDate: string } | null = null;

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        issueUpdate: ({ variables }) => {
          updatedDue = {
            id: typeof variables['id'] === 'string' ? variables['id'] : '',
            dueDate: typeof variables['dueDate'] === 'string' ? variables['dueDate'] : '',
          };
          return { issueUpdate: { success: true } };
        },
        project: () =>
          gqlProject({
            name: 'Demo Project',
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Unscheduled backlog task',
                priority: 4,
                state: { name: 'Backlog', type: 'backlog' },
                canceledAt: null,
                assignee: { name: 'Nate Jones' },
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-102',
                title: 'Unscheduled todo task',
                priority: 4,
                state: { name: 'Todo', type: 'unstarted' },
                canceledAt: null,
                assignee: { name: 'Nate Jones' },
              }),
              gqlIssue({
                id: 'uuid-3',
                identifier: 'ENG-103',
                title: 'Unscheduled duplicate task',
                priority: 4,
                state: { name: 'Duplicate', type: 'backlog' },
                canceledAt: null,
                assignee: { name: 'Nate Jones' },
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              { id: 'uuid-1', identifier: 'ENG-101', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-2', identifier: 'ENG-102', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-3', identifier: 'ENG-103', relations: { nodes: [] }, children: { nodes: [] } },
            ],
          },
        }),
        workflowStates: () => ({
          workflowStates: {
            nodes: [
              { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'st-4', name: 'Duplicate', type: 'duplicate', position: 1 },
            ],
          },
        }),
      },
    });

    await page.goto('/app');

    // Main schedule table renders immediately without top drawer or "No issues with dates yet" panel
    await expect(page.locator('#gantt-export-target')).toBeVisible();
    await expect(page.locator('thead')).toBeVisible();
    await expect(page.locator('tr[data-milestone-row]')).toHaveCount(1);
    await expect(page.getByTestId('unscheduled-section')).toHaveCount(0);
    await expect(page.getByText('No issues with dates yet')).toHaveCount(0);

    // Active unscheduled rows render inline with blank timeline cells (duplicate omitted)
    await expect(page.locator('tr[data-task-id="ENG-101"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="ENG-102"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="ENG-103"]')).toHaveCount(0);
    await expect(page.locator('[data-task-bar]')).toHaveCount(0);
    await expect(page.locator('[data-today-cell="true"]').first()).toBeVisible();

    // Setting Due inline on ENG-101 renders its bar in place immediately
    const targetIso = isoOffsetDays(4);
    await page.locator('tr[data-task-id="ENG-101"] button[data-due-cell="ENG-101"]').click();
    const popover = page.locator('[data-popover="due-date"][data-popover-task="ENG-101"]');
    await expect(popover).toBeVisible();
    await expect(popover.locator('[data-day]').first()).toBeVisible();
    const targetDayBtn = popover.locator(`[data-day="${targetIso}"] button`);
    if ((await targetDayBtn.count()) === 0) {
      await popover.getByRole('button', { name: /next month/i }).click();
    }
    await targetDayBtn.click();
    await expect.poll(() => updatedDue).toEqual({ id: 'uuid-1', dueDate: targetIso });
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('renders 20+ unscheduled issues inline in the schedule table with header and scheduled bar visible in initial viewport', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    const scheduledIssue = gqlIssue({
      id: 'uuid-sched-1',
      identifier: 'ENG-101',
      title: 'Design valve manifold',
      description: `${startTagOffsetDays(-2)}\nManifold details`,
      dueDate: isoOffsetDays(5),
      canceledAt: null,
    });

    const unscheduledIssues = Array.from({ length: 25 }, (_, idx) => {
      const num = idx + 1;
      return gqlIssue({
        id: `uuid-unscheduled-${num}`,
        identifier: `ENG-2${String(num).padStart(2, '0')}`,
        title: `Unscheduled backlog item ${num}`,
        priority: 4,
        state: { name: 'Backlog', type: 'backlog' },
        canceledAt: null,
        assignee: { name: 'Nate Jones' },
      });
    });

    const allIssues = [scheduledIssue, ...unscheduledIssues];

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            issues: allIssues,
          }),
        relations: () => ({
          issues: {
            nodes: allIssues.map((n) => ({
              id: n.id,
              identifier: n.identifier,
              relations: { nodes: [] },
              children: { nodes: [] },
            })),
          },
        }),
        workflowStates: () => ({
          workflowStates: {
            nodes: [
              { id: 'st-1', name: 'Backlog', type: 'backlog', position: 0 },
              { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
            ],
          },
        }),
      },
    });

    await page.goto('/app');

    // Top Unscheduled drawer is gone; all issues render in one unified schedule table
    await expect(page.getByTestId('unscheduled-section')).toHaveCount(0);

    // Schedule table header remains visible within initial viewport
    const thead = page.locator('thead');
    await expect(thead).toBeVisible();
    const theadBox = await thead.boundingBox();
    const viewport = page.viewportSize();
    expect(theadBox).not.toBeNull();
    expect(viewport).not.toBeNull();
    if (!theadBox || !viewport) return;
    expect(theadBox.y).toBeGreaterThan(0);
    expect(theadBox.y + theadBox.height).toBeLessThan(viewport.height);

    // Scheduled task bar is visible at the top without scrolling, and unscheduled rows follow inline without bars
    const taskBar = page.locator('[data-task-bar="ENG-101"]');
    await expect(taskBar).toBeVisible();
    const taskBarBox = await taskBar.boundingBox();
    expect(taskBarBox).not.toBeNull();
    if (!taskBarBox) return;
    expect(taskBarBox.y + taskBarBox.height).toBeLessThan(viewport.height);

    await expect(page.locator('tr[data-task-id="ENG-201"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-201"]')).toHaveCount(0);
    await expect(page.locator('tbody tr[data-task-id]')).toHaveCount(26);

    expect(errors).toEqual([]);
  });

  test('renders completed tasks inline with active tasks in one unified section', async ({ page }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Unified Roadmap' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Unified Roadmap',
            startDate: isoOffsetDays(-14),
            targetDate: isoOffsetDays(20),
            issues: [
              gqlIssue({
                id: 'uuid-active-1',
                identifier: 'ENG-101',
                title: 'Design valve manifold',
                description: `${startTagOffsetDays(-2)}\nManifold details`,
                dueDate: isoOffsetDays(5),
              }),
              gqlIssue({
                id: 'uuid-active-2',
                identifier: 'ENG-102',
                title: 'Pressure test rig',
                description: `${startTagOffsetDays(1)}\nTest details`,
                dueDate: isoOffsetDays(9),
                priority: 3,
                state: { name: 'Todo', type: 'unstarted' },
                assignee: { name: 'Nate Jones' },
              }),
            ],
            doneIssues: [
              gqlIssue({
                id: 'uuid-done-1',
                identifier: 'ENG-100',
                title: 'Finalize CAD model',
                description: `${startTagOffsetDays(-10)}\nCAD completed early`,
                dueDate: isoOffsetDays(-3),
                priority: 1,
                state: { name: 'Done', type: 'completed' },
                completedAt: '2026-01-05T12:00:00Z',
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-done-1',
                identifier: 'ENG-100',
                relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'ENG-101' } }] },
                children: { nodes: [] },
              },
              {
                id: 'uuid-active-1',
                identifier: 'ENG-101',
                relations: { nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'ENG-100' } }] },
                children: { nodes: [] },
              },
              {
                id: 'uuid-active-2',
                identifier: 'ENG-102',
                relations: { nodes: [] },
                children: { nodes: [] },
              },
            ],
          },
        }),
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

    await page.goto('/app');

    // All 3 tasks (1 completed + 2 active) render in a single unified table with no separate Completed section
    const exportTarget = page.locator('#gantt-export-target');
    await expect(exportTarget.locator('table')).toHaveCount(1);
    const rows = exportTarget.locator('tbody tr[data-task-id]');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toHaveAttribute('data-task-id', 'ENG-100');
    await expect(rows.nth(1)).toHaveAttribute('data-task-id', 'ENG-101');
    await expect(rows.nth(2)).toHaveAttribute('data-task-id', 'ENG-102');

    // Completed task row and bar remain visually distinguishable inline
    const doneRow = page.locator('tr[data-task-id="ENG-100"]');
    await expect(doneRow).toHaveAttribute('data-task-done', 'true');
    const doneBar = page.locator('[data-task-bar="ENG-100"]');
    await expect(doneBar).toBeVisible();
    await expect(doneBar).toHaveClass(/\bbar-done\b/);
    await expect(doneBar).toContainText('Finalize CAD model');

    // Dependency arrow renders between completed blocker ENG-100 and active ENG-101 with neutral dark-theme stroke
    const arrow = exportTarget.locator('svg path[data-arrow-source="ENG-100"][data-arrow-target="ENG-101"]');
    const arrowHead = exportTarget.locator('svg path[data-arrow-head="ENG-100->ENG-101"]');
    await expect(arrow).toHaveCount(1);
    await expect(arrowHead).toHaveCount(1);
    await expect(arrow).toHaveAttribute('stroke', '#e4e4e7');
    await expect(arrowHead).toHaveAttribute('fill', '#e4e4e7');

    // Legend pop-up opens from Header in /app (and is no longer in FilterBar)
    const appHeader = page.locator('header');
    await expect(page.getByTestId('filter-bar').getByTestId('legend-button')).toHaveCount(0);
    const legendBtn = appHeader.getByTestId('legend-button');
    await expect(legendBtn).toBeVisible();
    await legendBtn.click();
    const legendDialog = page.getByRole('dialog', { name: 'Chart legend' });
    await expect(legendDialog).toBeVisible();
    await expect(legendDialog).toContainText('Milestone');
    await expect(legendDialog).toContainText('Schedule conflict');
    await page.keyboard.press('Escape');
    await expect(legendDialog).toHaveCount(0);
    await expect(legendBtn).toBeFocused();

    // ...routed with rounded elbows, and painted beneath the task bars
    await expect(arrow).toHaveAttribute('d', /^M[-\d\s.HVQA,]+$/);
    const arrowLayers = await page.evaluate(() => {
      const svg = document.querySelector('#gantt-export-target svg path[data-arrow-source]')?.closest('svg');
      const bar = document.querySelector('[data-task-bar="ENG-101"]');
      return {
        svg: svg ? Number(getComputedStyle(svg).zIndex) : null,
        bar: bar ? Number(getComputedStyle(bar).zIndex) : null,
      };
    });
    expect(arrowLayers.svg).not.toBeNull();
    expect(arrowLayers.bar).not.toBeNull();
    if (arrowLayers.svg === null || arrowLayers.bar === null) return;
    expect(arrowLayers.svg).toBeLessThan(arrowLayers.bar);

    // ...and re-measured when zooming moves the bars, so its arrowhead keeps landing 3px clear of its target
    const arrowEndsOnTarget = async () => {
      const d = await arrow.getAttribute('d');
      const headD = await arrowHead.getAttribute('d');
      const coords = headD?.match(/-?[\d.]+/g)?.map(Number) ?? [];
      const tipX = Number(coords[2]);
      const tipY = Number(coords[3]);
      const barBox = await page.locator('[data-task-bar="ENG-101"]').boundingBox();
      const innerBox = await exportTarget.locator('> div').boundingBox();
      if (!barBox || !innerBox) throw new Error('Missing bar/inner box');
      return {
        tipX,
        tipY,
        barLeft: barBox.x - innerBox.x,
        barRight: barBox.x + barBox.width - innerBox.x,
        barTop: barBox.y - innerBox.y,
        d,
      };
    };
    const beforeZoom = await arrowEndsOnTarget();
    // ENG-100 (-10..-3) abuts ENG-101 (-2..+5) with dx = 0 < 22px, so IT-279 enters ENG-101's top edge 3px clear
    expect(beforeZoom.tipX).toBeGreaterThanOrEqual(beforeZoom.barLeft + 8);
    expect(beforeZoom.tipX).toBeLessThanOrEqual(beforeZoom.barRight - 8);
    expect(beforeZoom.tipY).toBeCloseTo(beforeZoom.barTop - 3, 0);
    await page.keyboard.press('+');
    await expect.poll(async () => (await arrow.getAttribute('d')) !== beforeZoom.d, { timeout: 5000 }).toBe(true);
    const afterZoom = await arrowEndsOnTarget();
    expect(afterZoom.tipX).toBeGreaterThanOrEqual(afterZoom.barLeft + 8);
    expect(afterZoom.tipX).toBeLessThanOrEqual(afterZoom.barRight - 8);
    expect(afterZoom.tipY).toBeCloseTo(afterZoom.barTop - 3, 0);
    await page.keyboard.press('-');
    await expect(arrow).toBeVisible();

    // IT-105: Click arrow to highlight connected issues, Escape/background to clear, and drag-to-pan
    const hitTarget = exportTarget.locator('svg path[data-arrow-hit-target="ENG-100->ENG-101"]');
    await expect(hitTarget).toBeAttached();

    // Real pointer click at the midpoint of the arrow's path, so the browser's own hit-testing
    // has to resolve the click through the stacked bars, rows and overlays to the arrow
    const clickArrowMidpoint = async () => {
      await hitTarget.scrollIntoViewIfNeeded();
      const point = await hitTarget.evaluate((el) => {
        const path = el as unknown as SVGPathElement;
        const mid = path.getPointAtLength(path.getTotalLength() / 2);
        const matrix = path.getScreenCTM();
        if (!matrix) throw new Error('Missing CTM');
        return { x: mid.x * matrix.a + matrix.e, y: mid.y * matrix.d + matrix.f };
      });
      await page.mouse.click(point.x, point.y);
    };
    await clickArrowMidpoint();

    await expect(arrow).toHaveAttribute('data-selected', 'true');
    const row100 = page.locator('tr[data-task-id="ENG-100"]');
    const row101 = page.locator('tr[data-task-id="ENG-101"]');
    const row102 = page.locator('tr[data-task-id="ENG-102"]');
    const bar100 = page.locator('[data-task-bar="ENG-100"]');
    const bar101 = page.locator('[data-task-bar="ENG-101"]');
    const bar102 = page.locator('[data-task-bar="ENG-102"]');

    await expect(row100).toHaveAttribute('data-highlighted', 'true');
    await expect(row101).toHaveAttribute('data-highlighted', 'true');
    await expect(bar100).toHaveAttribute('data-highlighted', 'true');
    await expect(bar101).toHaveAttribute('data-highlighted', 'true');
    await expect(row102).not.toHaveAttribute('data-highlighted', 'true');
    await expect(bar102).not.toHaveAttribute('data-highlighted', 'true');

    // IT-146: Highlighted bar's computed box-shadow renders the purple accent ring; unhighlighted bar does not
    await expect(bar100).toHaveCSS('box-shadow', /rgb\(94, 106, 210\) 0px 0px 0px 3px/);
    await expect(bar102).not.toHaveCSS('box-shadow', /rgba?\(94, 106, 210/);

    // Pressing Escape clears arrow selection and unhighlights issues
    await page.keyboard.press('Escape');
    await expect(arrow).not.toHaveAttribute('data-selected', 'true');
    await expect(row100).not.toHaveAttribute('data-highlighted', 'true');
    await expect(row101).not.toHaveAttribute('data-highlighted', 'true');
    await expect(bar100).not.toHaveCSS('box-shadow', /rgba?\(94, 106, 210/);

    // Clicking arrow again selects it; clicking empty timeline background clears selection
    await clickArrowMidpoint();
    await expect(arrow).toHaveAttribute('data-selected', 'true');
    await page
      .locator('[data-timeline-background]')
      .first()
      .click({ position: { x: 50, y: 10 } });
    await expect(arrow).not.toHaveAttribute('data-selected', 'true');
    await expect(row100).not.toHaveAttribute('data-highlighted', 'true');

    // Drag-to-pan on timeline background still works
    const initialScroll = await exportTarget.evaluate((el) => el.scrollLeft);
    const bg = page.locator('[data-timeline-background]').first();
    const bgBox = await bg.boundingBox();
    expect(bgBox).not.toBeNull();
    if (!bgBox) return;
    await page.mouse.move(bgBox.x + 200, bgBox.y + 10);
    await page.mouse.down();
    await page.mouse.move(bgBox.x + 100, bgBox.y + 10, { steps: 5 });
    await page.mouse.up();
    const pannedScroll = await exportTarget.evaluate((el) => el.scrollLeft);
    expect(pannedScroll).toBeGreaterThan(initialScroll);

    // Header and FilterBar fit cleanly within the 1280px viewport without horizontal clipping
    // When idle (no active filters, Status visible, no external tasks), FilterBar collapses to 0px height (IT-301)
    const filterBar = page.getByTestId('filter-bar');
    const barBox = await filterBar.boundingBox();
    expect(barBox).not.toBeNull();
    if (!barBox) return;
    expect(barBox.x + barBox.width).toBeLessThanOrEqual(1280);
    expect(barBox.height).toBe(0);
    await expect(appHeader.getByTestId('sort-builder-trigger')).toBeVisible();
    await expect(filterBar.getByTestId('sort-builder-trigger')).toHaveCount(0);
    const headerBox = await appHeader.boundingBox();
    expect(headerBox).not.toBeNull();
    if (!headerBox) return;
    expect(headerBox.x + headerBox.width).toBeLessThanOrEqual(1280);
    const lastHeaderButton = appHeader.getByRole('button').last();
    const lastHeaderButtonBox = await lastHeaderButton.boundingBox();
    expect(lastHeaderButtonBox).not.toBeNull();
    if (!lastHeaderButtonBox) return;
    expect(lastHeaderButtonBox.x + lastHeaderButtonBox.width).toBeLessThanOrEqual(1280);

    // DetailPanel shows Completed (not overdue) for past-due completed tasks
    await doneBar.click();
    await expect(page.getByText('CAD completed early')).toBeVisible();
    await expect(page.getByText('(Completed)')).toBeVisible();
    await page.keyboard.press('Escape');

    // Completed toggle, inside the Status column filter, hides and restores completed tasks
    const statusFilterBtn = page.getByTestId('column-filter-status');
    await statusFilterBtn.click();
    const completedToggle = page.getByRole('button', { name: /Completed tasks/ });
    await expect(completedToggle).toHaveAttribute('aria-pressed', 'true');
    await completedToggle.click();
    await expect(completedToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-task-bar="ENG-100"]')).toHaveCount(0);
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.getByText('Completed hidden')).toBeVisible();

    // The Status header surfaces the active filter indicator
    await expect(page.locator('th[data-column-key="status"]')).toHaveAttribute('data-filter-active', 'true');

    await completedToggle.click();
    await expect(page.locator('[data-task-bar="ENG-100"]')).toBeVisible();
    await expect(page.getByText('Completed hidden')).toHaveCount(0);

    // Escape closes the popover and the bar no longer offers a grouping control
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Filter by status' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'No grouping' })).toHaveCount(0);

    // Arrows still render with no grouping control left to suppress them
    await expect(exportTarget.locator('table')).toHaveCount(1);
    await expect(exportTarget.locator('tbody tr[data-task-id]')).toHaveCount(3);
    await expect(exportTarget.locator('svg path[data-arrow-source]')).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test('colours task bars by schedule state rather than priority', async ({ page }) => {
    const errors = trackErrors(page);

    // Priorities are deliberately mismatched with the states, so any priority colour would show
    const issue = (
      identifier: string,
      title: string,
      state: { name: string; type: string },
      startOffset: number | null,
      dueOffset: number,
      priority: number,
    ) =>
      gqlIssue({
        id: `uuid-${identifier}`,
        identifier,
        title,
        description: startOffset === null ? title : `${startTagOffsetDays(startOffset)}\n${title}`,
        dueDate: isoOffsetDays(dueOffset),
        priority,
        state,
        completedAt: state.type === 'completed' ? '2026-01-05T12:00:00Z' : null,
      });

    const started = { name: 'In Progress', type: 'started' };
    const todo = { name: 'Todo', type: 'unstarted' };

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'State Colours' }] } }),
        externalLinks: () => ({
          project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
        }),
        project: () =>
          gqlProject({
            name: 'State Colours',
            startDate: isoOffsetDays(-14),
            targetDate: isoOffsetDays(20),
            issues: [
              issue('ENG-301', 'Overdue while in progress', started, -6, -2, 4),
              issue('ENG-302', 'Being worked on', started, -1, 5, 1),
              issue('ENG-303', 'Should have started', todo, -3, 4, 1),
              issue('ENG-304', 'No start date', todo, null, 6, 1),
              issue('ENG-305', 'Starts later', todo, 2, 8, 1),
            ],
            doneIssues: [issue('ENG-300', 'Finished late', { name: 'Done', type: 'completed' }, -10, -4, 1)],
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

    await page.goto('/app');

    const bar = (id: string) => page.locator(`[data-task-bar="${id}"]`);
    await expect(bar('ENG-300')).toBeVisible();

    // Done wins over a missed due date; overdue wins over being in progress
    await expect(bar('ENG-300')).toHaveClass(/\bbar-done\b/);
    expect(await bar('ENG-300').evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('rgb(63, 120, 86)');
    await expect(bar('ENG-301')).toHaveClass(/\bbar-overdue\b/);
    await expect(bar('ENG-302')).toHaveClass(/\bbar-in-progress\b/);
    await expect(bar('ENG-303')).toHaveClass(/\bbar-late-start\b/);
    // No start date is never "late to start", and a start date still ahead is simply not started
    await expect(bar('ENG-304')).toHaveClass(/\bbar-not-started\b/);
    await expect(bar('ENG-305')).toHaveClass(/\bbar-not-started\b/);

    // Red no longer pulses now that it is the only "late" signal
    await expect(bar('ENG-301')).toHaveCSS('animation-name', 'none');

    // ENG-301 is Low priority (formerly green) now rendering red, while
    // ENG-302..ENG-304 are Urgent rendering blue/amber/grey, so priority is not what the bar says
    const backgrounds = await page.evaluate(() =>
      ['ENG-301', 'ENG-302', 'ENG-303', 'ENG-304'].map((id) => {
        const el = document.querySelector(`[data-task-bar="${id}"]`);
        return el ? getComputedStyle(el).backgroundImage : '';
      }),
    );
    expect(backgrounds[0]).toContain('rgb(220, 38, 38)'); // overdue red
    expect(backgrounds[1]).toContain('rgb(48, 98, 224)'); // in-progress blue
    expect(backgrounds[2]).toContain('rgb(161, 70, 8)'); // late-start amber
    expect(backgrounds[3]).toContain('rgb(104, 104, 115)'); // not-started grey
    expect(new Set(backgrounds).size).toBe(4);
    // ...and the in-progress blue stays clear of the accent purple used for selection
    expect(backgrounds[1]).not.toContain('rgb(94, 106, 210)');

    expect(errors).toEqual([]);
  });

  test('renders overdue tasks ending verbatim on their due date without extending to today', async ({ page }) => {
    const errors = trackErrors(page);
    const mutations: string[] = [];

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        externalLinks: () => ({
          project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
        }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-15),
            targetDate: isoOffsetDays(10),
            issues: [
              gqlIssue({
                id: 'uuid-overdue-start',
                identifier: 'ENG-201',
                title: 'Overdue with start date',
                description: `${startTagOffsetDays(-12)}\nStarted 12 days ago`,
                dueDate: isoOffsetDays(-6),
              }),
              gqlIssue({
                id: 'uuid-overdue-nostart',
                identifier: 'ENG-202',
                title: 'Overdue without start date',
                description: 'No start tag',
                dueDate: isoOffsetDays(-5),
                priority: 3,
                state: { name: 'Todo', type: 'unstarted' },
                assignee: { name: 'Nate Jones' },
              }),
              gqlIssue({
                id: 'uuid-future',
                identifier: 'ENG-203',
                title: 'On-time future task',
                description: `${startTagOffsetDays(-2)}\nActive task`,
                dueDate: isoOffsetDays(3),
                priority: 3,
                state: { name: 'Todo', type: 'unstarted' },
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        }),
        issueUpdate: ({ query }) => {
          mutations.push(query);
          return { issueUpdate: { success: true } };
        },
      },
    });

    await page.goto('/app');

    const bar201 = page.locator('[data-task-bar="ENG-201"]');
    const bar202 = page.locator('[data-task-bar="ENG-202"]');
    const bar203 = page.locator('[data-task-bar="ENG-203"]');
    await expect(bar201).toBeVisible();
    await expect(bar202).toBeVisible();
    await expect(bar203).toBeVisible();

    // Zero automatic due-date mutations on load
    expect(mutations).toEqual([]);

    // ENG-201 (-12d -> -6d, 7 days * 28px = 196px) and ENG-202 (due -5d, 2 days * 28px = 56px)
    // must end strictly on their due dates (5–6 days BEFORE today), not stretched to today.
    const box201 = await bar201.boundingBox();
    const box202 = await bar202.boundingBox();
    const box203 = await bar203.boundingBox();
    expect(box201).not.toBeNull();
    expect(box202).not.toBeNull();
    expect(box203).not.toBeNull();
    if (!box201 || !box202 || !box203) return;

    // ENG-201 spans 7 days (-12d..-6d -> 196px minus 6px visual inset = 190px)
    expect(Math.round(box201.width)).toBe(190);
    // ENG-202 spans 2 days (-6d..-5d -> 56px minus 6px visual inset = 50px) and ends 1 day (28px) after ENG-201
    expect(Math.round(box202.width)).toBe(50);
    expect(Math.round(box202.x + box202.width - (box201.x + box201.width))).toBe(28);
    // ENG-203 (-2d..+3d) ends 8 days (224px) after ENG-202 (-5d)
    expect(Math.round(box203.x + box203.width - (box202.x + box202.width))).toBe(224);

    // Overdue bars keep overdue visual status + verbatim due date in DetailPanel
    await expect(bar201).toHaveClass(/\bbar-overdue\b/);
    await bar201.click();
    await expect(page.getByText('6d overdue')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('shows configurable schedule columns with assignee and status by default', async ({ page }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            targetDate: isoOffsetDays(20),
            milestones: [
              {
                id: 'ms-1',
                name: 'Beta Release',
                description: 'Initial milestone',
                targetDate: isoOffsetDays(10),
                sortOrder: 1,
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
                dueDate: isoOffsetDays(5),
                projectMilestone: { id: 'ms-1' },
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-102',
                title: 'Pressure test rig',
                description: `${startTagOffsetDays(1)}\nTest details`,
                dueDate: isoOffsetDays(9),
                priority: 3,
                state: { name: 'Todo', type: 'unstarted' },
                assignee: { name: 'Nate Jones' },
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'ENG-101',
                relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'ENG-102' } }] },
                children: { nodes: [] },
              },
              {
                id: 'uuid-2',
                identifier: 'ENG-102',
                relations: { nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'ENG-101' } }] },
                children: { nodes: [] },
              },
            ],
          },
        }),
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

    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();

    const headers = page.locator('#gantt-export-target thead th');
    const headerLabels = async () => (await headers.allInnerTexts()).slice(0, -1).map((t) => t.split('\n')[0]);

    // Default columns: ID, issue, assignee, status, due date — priority is no longer shown
    expect(await headerLabels()).toEqual(['ID', 'ISSUE', 'ASSIGNEE', 'STATUS', 'DUE']);

    // The ID column leads the row and holds the issue ID
    await expect(page.locator('tr[data-task-id="ENG-101"] td').nth(0)).toContainText('ENG-101');

    // Assignee and status are real columns, not just icons in the task cell
    const assigneeCell = page.locator('tr[data-task-id="ENG-101"] td').nth(2);
    await expect(assigneeCell).toContainText('Andrew Phillips');
    const statusCell = page.locator('tr[data-task-id="ENG-101"] td').nth(3);
    await expect(statusCell).toContainText('In Progress');
    await expect(statusCell.locator('[data-status-bubble="ENG-101"]')).toBeVisible();

    // Right-clicking a header opens the column context menu, whose "Choose columns…" item opens the picker
    await headers.nth(1).click({ button: 'right' });
    const colMenu = page.getByRole('menu', { name: 'Issue column options' });
    await expect(colMenu).toBeVisible();
    await colMenu.getByRole('menuitem', { name: 'Choose columns…' }).click();
    const picker = page.getByRole('group', { name: 'Columns' });
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('checkbox', { name: 'Issue', exact: true })).toBeDisabled();
    await expect(picker.getByRole('checkbox', { name: 'Issue', exact: true })).toBeChecked();
    await expect(picker.getByRole('checkbox', { name: 'Issue ID' })).toBeChecked();
    // ID is listed ahead of Issue, matching the table order
    const pickerLabels = await picker
      .getByRole('checkbox')
      .evaluateAll((els) => els.map((el) => el.closest('label')?.textContent.trim()));
    expect(pickerLabels.indexOf('Issue ID')).toBeLessThan(pickerLabels.indexOf('Issue'));
    // The menu is wider than the ID header it hangs from, so it must paint over the Issue header
    // beside it: sample the top-right corner of the menu, which overhangs that header
    const menuBox = await picker.boundingBox();
    const topRightHit = await picker.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.right - 6, r.top + 4);
      return !!hit && el.contains(hit);
    });
    const issueHeaderBox = await headers.nth(1).boundingBox();
    expect(menuBox).not.toBeNull();
    expect(issueHeaderBox).not.toBeNull();
    if (!menuBox || !issueHeaderBox) return;
    expect(menuBox.x + menuBox.width).toBeGreaterThan(issueHeaderBox.x + 20);
    expect(menuBox.y).toBeLessThan(issueHeaderBox.y + issueHeaderBox.height);
    expect(topRightHit).toBe(true);
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);

    const pickerButton = page.getByRole('button', { name: 'Choose columns' });
    await pickerButton.click();
    await expect(picker).toBeVisible();

    // Project column is removed from the ColumnPicker
    await expect(picker.getByRole('checkbox', { name: 'Project' })).toHaveCount(0);

    // Every optional column can be shown (appended in toggle order) and reordered in the picker (IT-290)
    for (const label of ['Start date', 'Priority', 'Sub-issue progress']) {
      await picker.getByRole('checkbox', { name: label }).check();
    }
    expect(await headerLabels()).toEqual([
      'ID',
      'ISSUE',
      'ASSIGNEE',
      'STATUS',
      'DUE',
      'START',
      'PRIORITY',
      'SUB-ISSUES',
    ]);
    await picker.locator('[data-column-picker-row="start"] [data-column-move="up"]').click();
    expect(await headerLabels()).toEqual([
      'ID',
      'ISSUE',
      'ASSIGNEE',
      'STATUS',
      'START',
      'DUE',
      'PRIORITY',
      'SUB-ISSUES',
    ]);
    await expect(page.locator('tr[data-task-id="ENG-101"] td').nth(0)).toContainText('ENG-101');

    // ...and hidden again
    await picker.getByRole('checkbox', { name: 'Assignee' }).uncheck();
    expect(await headerLabels()).not.toContain('ASSIGNEE');
    await picker.getByRole('checkbox', { name: 'Assignee' }).check();

    // Hiding the status column keeps the status dropdown reachable in the task cell
    await picker.getByRole('checkbox', { name: 'Status' }).uncheck();
    expect(await headerLabels()).not.toContain('STATUS');
    await expect(page.locator('button[data-status-bubble="ENG-101"]')).toBeVisible();
    await picker.getByRole('checkbox', { name: 'Status' }).check();

    // The last optional column can't be hidden: that would leave only the issue column
    for (const label of ['Assignee', 'Status', 'Start date', 'Due date', 'Priority', 'Sub-issue progress']) {
      await picker.getByRole('checkbox', { name: label }).uncheck();
    }
    expect(await headerLabels()).toEqual(['ID', 'ISSUE']);
    await expect(picker.getByRole('checkbox', { name: 'Issue ID' })).toBeDisabled();
    await picker.getByRole('checkbox', { name: 'Due date' }).check();
    await expect(picker.getByRole('checkbox', { name: 'Issue ID' })).toBeEnabled();

    // Back to a full set with non-canonical ordering (including crossing index 0) for resize and reload checks
    await page.getByRole('button', { name: 'Reset to defaults' }).click();
    for (const label of ['Start date', 'Priority', 'Sub-issue progress']) {
      await picker.getByRole('checkbox', { name: label }).check();
    }
    // Move Issue up past ID (crosses index 0) and keep Priority before Start so order is non-canonical
    await picker.locator('[data-column-picker-row="task"] [data-column-move="up"]').click();
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape');

    // Resizing works for a column that isn't shown by default
    const statusHeader = headers.nth(3);
    const before = await statusHeader.boundingBox();
    expect(before).not.toBeNull();
    if (!before) return;
    await page.mouse.move(before.x + before.width - 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width + 60, before.y + before.height / 2, { steps: 8 });
    await page.mouse.up();
    const after = await statusHeader.boundingBox();
    expect(after).not.toBeNull();
    if (!after) return;
    expect(after.width).toBeGreaterThan(before.width + 40);

    // The non-canonical order and widths survive a reload
    await page.reload();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    expect(await headerLabels()).toEqual([
      'ISSUE',
      'ID',
      'ASSIGNEE',
      'STATUS',
      'DUE',
      'START',
      'PRIORITY',
      'SUB-ISSUES',
    ]);
    expect((await headers.nth(3).boundingBox())?.width).toBeCloseTo(after.width, 0);

    // Reset puts the defaults back
    await page.getByRole('button', { name: 'Choose columns' }).click();
    await page.getByRole('button', { name: 'Reset to defaults' }).click();
    expect(await headerLabels()).toEqual(['ID', 'ISSUE', 'ASSIGNEE', 'STATUS', 'DUE']);

    expect(errors).toEqual([]);
  });

  test('freezes visible schedule columns on desktop and falls back to ID and Issue at 800px during horizontal scroll', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            targetDate: isoOffsetDays(90),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Design valve manifold',
                description: `${startTagOffsetDays(-2)}\nManifold details`,
                dueDate: isoOffsetDays(5),
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-102',
                title: 'Commissioning phase',
                description: `${startTagOffsetDays(40)}\nCommissioning`,
                dueDate: isoOffsetDays(60),
                priority: 3,
                state: { name: 'Todo', type: 'unstarted' },
                assignee: { name: 'Nate Jones' },
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        workflowStates: () => ({
          workflowStates: {
            nodes: [
              { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
            ],
          },
        }),
      },
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();

    // 1. On desktop, all visible schedule columns (id, task, assignee, status, due) are frozen
    for (const col of ['id', 'task', 'assignee', 'status', 'due']) {
      await expect(page.locator(`th[data-column-key="${col}"]`)).toHaveAttribute('data-frozen', 'true');
      await expect(page.locator(`tr[data-task-id="ENG-101"] td[data-column-key="${col}"]`)).toHaveAttribute(
        'data-frozen',
        'true',
      );
    }

    // Sticky body cells must have an opaque background so timeline elements do not bleed through
    const cellBg = await page
      .locator('tr[data-task-id="ENG-101"] td[data-column-key="task"]')
      .evaluate((el) => window.getComputedStyle(el).backgroundColor);
    expect(cellBg).toMatch(/^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/);

    // Z-index hierarchy: headers are higher than sticky body cells, which are higher than timeline bars/arrows
    const headerZIndex = await page
      .locator('th[data-column-key="task"]')
      .evaluate((el) => window.getComputedStyle(el).zIndex);
    const cellZIndex = await page
      .locator('tr[data-task-id="ENG-101"] td[data-column-key="task"]')
      .evaluate((el) => window.getComputedStyle(el).zIndex);
    expect(Number(headerZIndex)).toBe(10);
    expect(Number(cellZIndex)).toBe(6);
    expect(Number(headerZIndex)).toBeGreaterThan(Number(cellZIndex));
    expect(Number(cellZIndex)).toBeGreaterThanOrEqual(3);

    const scrollContainer = page.locator('#gantt-export-target');

    // Record pre-scroll bounding boxes on desktop
    const taskHeaderBefore = await page.locator('th[data-column-key="task"]').boundingBox();
    const assigneeHeaderBefore = await page.locator('th[data-column-key="assignee"]').boundingBox();
    const statusHeaderBefore = await page.locator('th[data-column-key="status"]').boundingBox();
    const dueHeaderBefore = await page.locator('th[data-column-key="due"]').boundingBox();
    const taskCellBefore = await page.locator('tr[data-task-id="ENG-101"] td[data-column-key="task"]').boundingBox();
    const barBefore = await page.locator('[data-task-bar="ENG-101"]').boundingBox();

    // Scroll horizontally by 250px
    await scrollContainer.evaluate((el) => {
      el.scrollLeft = 250;
    });
    await expect.poll(async () => scrollContainer.evaluate((el) => el.scrollLeft)).toBe(250);

    // Verify all frozen schedule column headers and cells stay pinned at their exact offsets
    const taskHeaderAfter = await page.locator('th[data-column-key="task"]').boundingBox();
    const assigneeHeaderAfter = await page.locator('th[data-column-key="assignee"]').boundingBox();
    const statusHeaderAfter = await page.locator('th[data-column-key="status"]').boundingBox();
    const dueHeaderAfter = await page.locator('th[data-column-key="due"]').boundingBox();
    const taskCellAfter = await page.locator('tr[data-task-id="ENG-101"] td[data-column-key="task"]').boundingBox();
    const barAfter = await page.locator('[data-task-bar="ENG-101"]').boundingBox();

    expect(taskHeaderBefore).not.toBeNull();
    expect(assigneeHeaderBefore).not.toBeNull();
    expect(statusHeaderBefore).not.toBeNull();
    expect(dueHeaderBefore).not.toBeNull();
    expect(taskCellBefore).not.toBeNull();
    expect(barBefore).not.toBeNull();
    expect(taskHeaderAfter).not.toBeNull();
    expect(assigneeHeaderAfter).not.toBeNull();
    expect(statusHeaderAfter).not.toBeNull();
    expect(dueHeaderAfter).not.toBeNull();
    expect(taskCellAfter).not.toBeNull();
    expect(barAfter).not.toBeNull();
    if (
      !taskHeaderBefore ||
      !assigneeHeaderBefore ||
      !statusHeaderBefore ||
      !dueHeaderBefore ||
      !taskCellBefore ||
      !barBefore ||
      !taskHeaderAfter ||
      !assigneeHeaderAfter ||
      !statusHeaderAfter ||
      !dueHeaderAfter ||
      !taskCellAfter ||
      !barAfter
    ) {
      return;
    }

    expect(taskHeaderAfter.x).toBeCloseTo(taskHeaderBefore.x, 1);
    expect(assigneeHeaderAfter.x).toBeCloseTo(assigneeHeaderBefore.x, 1);
    expect(statusHeaderAfter.x).toBeCloseTo(statusHeaderBefore.x, 1);
    expect(dueHeaderAfter.x).toBeCloseTo(dueHeaderBefore.x, 1);
    expect(taskCellAfter.x).toBeCloseTo(taskCellBefore.x, 1);

    // Timeline bar must have scrolled left
    expect(barAfter.x).toBeCloseTo(barBefore.x - 250, 1);

    // 2. Between the breakpoint and a roomy desktop, the frozen set would crowd the timeline,
    // so only ID and Issue stay pinned, side by side
    await scrollContainer.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await page.setViewportSize({ width: 800, height: 800 });
    await expect(page.locator('th[data-column-key="id"]')).toHaveAttribute('data-frozen', 'true');
    await expect(page.locator('th[data-column-key="task"]')).toHaveAttribute('data-frozen', 'true');
    await expect(page.locator('th[data-column-key="assignee"]')).not.toHaveAttribute('data-frozen');
    const idMidBox = await page.locator('th[data-column-key="id"]').boundingBox();
    const taskMidBox = await page.locator('th[data-column-key="task"]').boundingBox();
    expect(idMidBox).not.toBeNull();
    expect(taskMidBox).not.toBeNull();
    if (!idMidBox || !taskMidBox) return;
    expect(taskMidBox.x).toBeCloseTo(idMidBox.x + idMidBox.width, 1);

    expect(errors).toEqual([]);
  });

  test('filters from column headers, displays active indicators on Start and Due, and clears filter when column is hidden', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            targetDate: isoOffsetDays(20),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Design valve manifold',
                description: `${startTagOffsetDays(-2)}\nManifold details`,
                dueDate: isoOffsetDays(5),
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-102',
                title: 'Pressure test rig',
                description: `${startTagOffsetDays(1)}\nTest details`,
                dueDate: isoOffsetDays(9),
                priority: 3,
                state: { name: 'Todo', type: 'unstarted' },
                assignee: { name: 'Nate Jones' },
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
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();

    // 1. Assignee filtering from header
    const assigneeFilterBtn = page.getByTestId('column-filter-assignee');
    await expect(assigneeFilterBtn).toBeVisible();
    await assigneeFilterBtn.click();
    await page.getByRole('option', { name: /Nate Jones/ }).click();

    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toHaveCount(0);
    await expect(page.locator('th[data-column-key="assignee"]')).toHaveAttribute('data-filter-active', 'true');

    // 2. Hiding the Assignee column via ColumnPicker immediately clears its filter
    await page.getByRole('button', { name: 'Choose columns' }).click();
    const picker = page.getByRole('group', { name: 'Columns' });
    await expect(picker).toBeVisible();
    await picker.getByRole('checkbox', { name: 'Assignee' }).uncheck();
    await page.keyboard.press('Escape');

    // Both tasks are restored because hidden column filter was automatically cleared
    await expect(page.locator('th[data-column-key="assignee"]')).toHaveCount(0);
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();

    // 3. Date range filter from Due header and Start header:
    // First, show Start date column so both Start and Due are visible
    await page.getByRole('button', { name: 'Choose columns' }).click();
    await picker.getByRole('checkbox', { name: 'Start date' }).check();
    await picker.getByRole('checkbox', { name: 'Assignee' }).check();
    await page.keyboard.press('Escape');

    const dueFilterBtn = page.getByTestId('column-filter-due');
    const startFilterBtn = page.getByTestId('column-filter-start');
    await expect(dueFilterBtn).toBeVisible();
    await expect(startFilterBtn).toBeVisible();

    // Opening date range from Due header
    await dueFilterBtn.click();
    const dateDialog = page.getByRole('dialog', { name: 'Filter by date range' });
    await expect(dateDialog).toBeVisible();
    // Select dates in DayPicker to complete the range
    await dateDialog.locator('button').filter({ hasText: /^10$/ }).first().click();
    await dateDialog.locator('button').filter({ hasText: /^20$/ }).first().click();
    const applyButton = dateDialog.getByRole('button', { name: 'Apply' });
    await expect(applyButton).toBeEnabled();
    await applyButton.click();
    await expect(dateDialog).toHaveCount(0);

    // Both Start and Due headers now show the active filter indicator!
    await expect(page.locator('th[data-column-key="start"]')).toHaveAttribute('data-filter-active', 'true');
    await expect(page.locator('th[data-column-key="due"]')).toHaveAttribute('data-filter-active', 'true');

    // Clear the date range filter from Start header
    await startFilterBtn.click();
    await expect(dateDialog).toBeVisible();
    await dateDialog.getByRole('button', { name: 'Clear' }).click();
    await expect(dateDialog).toHaveCount(0);
    await expect(page.locator('th[data-column-key="start"]')).not.toHaveAttribute('data-filter-active', 'true');
    await expect(page.locator('th[data-column-key="due"]')).not.toHaveAttribute('data-filter-active', 'true');

    // 4. Status column hiding preserves completed visibility and provides compact toggle if Status hidden
    await page.getByTestId('column-filter-status').click();
    const statusDialog = page.getByRole('dialog', { name: 'Filter by status' });
    await expect(statusDialog).toBeVisible();
    const completedToggle = statusDialog.getByRole('button', { name: /Completed tasks/ });
    await completedToggle.click(); // Hide completed
    await page.keyboard.press('Escape');
    await expect(page.locator('th[data-column-key="status"]')).toHaveAttribute('data-filter-active', 'true');

    // Now hide Status column via picker
    await page.getByRole('button', { name: 'Choose columns' }).click();
    await picker.getByRole('checkbox', { name: 'Status' }).uncheck();
    await page.keyboard.press('Escape');

    // Status column is hidden, and compact Completed button appears in FilterBar
    await expect(page.locator('th[data-column-key="status"]')).toHaveCount(0);
    const compactCompleted = page.getByTestId('filter-bar').getByRole('button', { name: 'Completed', exact: true });
    await expect(compactCompleted).toBeVisible();
    await expect(compactCompleted).toHaveAttribute('aria-pressed', 'false');

    // Toggle completed back to shown via the desktop FilterBar button
    await compactCompleted.click();
    await expect(compactCompleted).toHaveAttribute('aria-pressed', 'true');

    expect(errors).toEqual([]);
  });

  test('keeps sticky header popovers open and closes non-sticky popovers during horizontal scroll', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            targetDate: isoOffsetDays(90),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Design valve manifold',
                description: `${startTagOffsetDays(-2)}\nManifold details`,
                dueDate: isoOffsetDays(5),
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        }),
      },
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();

    // On roomy desktop (1280px), Due column is sticky/frozen. Popover remains open on scroll.
    const dueFilterBtn = page.getByTestId('column-filter-due');
    await dueFilterBtn.click();
    const dialog = page.getByRole('dialog', { name: 'Filter by date range' });
    await expect(dialog).toBeVisible();

    const scrollContainer = page.locator('#gantt-export-target');
    await scrollContainer.evaluate((el) => {
      el.scrollLeft = 150;
    });

    // Sticky column header anchor did not move relative to viewport, so popover remains open
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // On narrow desktop (800px, onlyTaskFrozen), Due column is non-sticky and scrolls under frozen columns
    await scrollContainer.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await page.setViewportSize({ width: 800, height: 800 });
    await dueFilterBtn.click();
    await expect(dialog).toBeVisible();

    // Scroll horizontally: anchor moves, so popover closes cleanly instead of detaching/floating
    await scrollContainer.evaluate((el) => {
      el.scrollLeft = 150;
    });
    await expect(dialog).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('buffers first bar click while lazy DetailPanel chunk loads', async ({ page }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        viewer: () => ({ viewer: { id: 'usr-1', name: 'Andrew Phillips' } }),
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            targetDate: isoOffsetDays(20),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Design valve manifold',
                description: `${startTagOffsetDays(-2)}\nManifold details`,
                dueDate: isoOffsetDays(5),
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-102',
                title: 'Pressure test rig',
                description: `${startTagOffsetDays(1)}\nTest details`,
                dueDate: isoOffsetDays(9),
                priority: 3,
                state: { name: 'Todo', type: 'unstarted' },
                assignee: { name: 'Nate Jones' },
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        }),
      },
    });

    let releaseChunk!: () => void;
    const chunkGate = new Promise<void>((resolve) => {
      releaseChunk = resolve;
    });
    let detailRequested = 0;
    await page.route('**/assets/DetailPanel-*.js', async (route) => {
      detailRequested += 1;
      await chunkGate;
      await route.continue();
    });

    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect.poll(() => detailRequested).toBe(1);

    // Click ENG-101 then ENG-102 while DetailPanel chunk is still in-flight (last-write-wins)
    await page.locator('[data-task-bar="ENG-101"]').click();
    await expect(page.getByText('Manifold details')).toHaveCount(0);
    await page.locator('[data-task-bar="ENG-102"]').click();
    await expect(page.getByText('Test details')).toHaveCount(0);

    releaseChunk();
    await expect(page.getByText('Test details')).toBeVisible();
    await expect(page.getByText('Manifold details')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('exports the chart as real PNG and PDF downloads via Account -> Export', async ({ page }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        viewer: () => ({ viewer: { id: 'usr-1', name: 'Andrew Phillips' } }),
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-5),
            targetDate: isoOffsetDays(15),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Design valve manifold',
                description: startTagOffsetDays(-2),
                dueDate: isoOffsetDays(5),
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        externalLinks: () => ({
          project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
        }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        }),
      },
    });

    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();

    // PNG download
    await page.getByTitle('Account').click();
    await page.getByRole('button', { name: 'Export' }).click();
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('group', { name: 'Export options' }).getByRole('button', { name: 'Export as PNG' }).click(),
    ]);
    expect(pngDownload.suggestedFilename()).toMatch(/^gantt-\d{4}-\d{2}-\d{2}\.png$/);
    await expect(page.getByText('Exported as PNG')).toBeVisible();

    // PDF download
    await page.getByTitle('Account').click();
    await page.getByRole('button', { name: 'Export' }).click();
    const [pdfDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('group', { name: 'Export options' }).getByRole('button', { name: 'Export as PDF' }).click(),
    ]);
    expect(pdfDownload.suggestedFilename()).toMatch(/^gantt-\d{4}-\d{2}-\d{2}\.pdf$/);
    await expect(page.getByText('Exported as PDF')).toBeVisible();

    expect(
      errors.filter((e) => !e.includes('Error inlining remote css file') && !e.includes('fonts.googleapis.com')),
    ).toEqual([]);
  });

  test('sorts schedule items by clicking column headers (asc -> desc -> clear), preserves hierarchy and empty-last invariant, and guards manual reorder (IT-288)', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Sort Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Sort Project',
            startDate: isoOffsetDays(-10),
            targetDate: null,
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-10',
                title: 'Parent late due',
                description: startTagOffsetDays(1),
                dueDate: isoOffsetDays(15),
                assignee: { name: 'Charlie' },
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-11',
                title: 'Child second',
                description: startTagOffsetDays(1),
                dueDate: isoOffsetDays(6),
                assignee: { name: 'Bob' },
                parent: { id: 'uuid-1', identifier: 'ENG-10' },
              }),
              gqlIssue({
                id: 'uuid-3',
                identifier: 'ENG-12',
                title: 'Child first',
                description: startTagOffsetDays(1),
                dueDate: isoOffsetDays(3),
                assignee: { name: 'Alice' },
                parent: { id: 'uuid-1', identifier: 'ENG-10' },
              }),
              gqlIssue({
                id: 'uuid-4',
                identifier: 'ENG-2',
                title: 'Top early due',
                description: startTagOffsetDays(1),
                dueDate: isoOffsetDays(5),
                assignee: { name: 'Alice' },
              }),
              gqlIssue({
                id: 'uuid-5',
                identifier: 'ENG-99',
                title: 'Unscheduled unassigned',
                assignee: null,
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'ENG-10',
                relations: { nodes: [] },
                children: { nodes: [{ id: 'uuid-2' }, { id: 'uuid-3' }] },
              },
              { id: 'uuid-2', identifier: 'ENG-11', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-3', identifier: 'ENG-12', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-4', identifier: 'ENG-2', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-5', identifier: 'ENG-99', relations: { nodes: [] }, children: { nodes: [] } },
            ],
          },
        }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        }),
      },
    });

    await page.goto('/app');
    const rowIds = () =>
      page
        .locator('tbody tr[data-task-id]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-task-id') ?? ''));

    await expect(page.locator('tr[data-task-id="ENG-10"]')).toBeVisible();

    // Expand parent ENG-10 so sub-issues ENG-11 and ENG-12 are visible
    await page.locator('button[data-collapse-toggle="ENG-10"]').click();
    await expect(page.locator('tr[data-task-id="ENG-12"]')).toBeVisible();

    // 1. Click Due header -> ascending (ENG-2 day+5 before ENG-10 day+15; children under ENG-10 sorted ENG-12 day+3 -> ENG-11 day+6; unscheduled ENG-99 last)
    const dueTh = page.locator('th[data-column-key="due"]');
    const dueTrigger = page.locator('[data-sort-trigger="due"]');
    await expect(dueTh).toHaveAttribute('aria-sort', 'none');
    await dueTrigger.click();
    await expect(dueTh).toHaveAttribute('aria-sort', 'ascending');
    expect(await rowIds()).toEqual(['ENG-2', 'ENG-10', 'ENG-12', 'ENG-11', 'ENG-99']);

    // 2. Manual reorder while sorted is guarded with info toast and disabled grip styling
    await expect(page.locator('[data-reorder-grip="ENG-2"]')).toHaveAttribute('data-disabled', 'true');
    const row2 = page.locator('tr[data-task-id="ENG-2"]');
    await row2.focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page.getByText('Clear active sort to reorder rows manually')).toBeVisible();
    expect(await rowIds()).toEqual(['ENG-2', 'ENG-10', 'ENG-12', 'ENG-11', 'ENG-99']);

    // 3. Click Due header again -> descending (ENG-10 -> ENG-11 -> ENG-12 -> ENG-2; unscheduled ENG-99 STILL last!)
    await dueTrigger.click();
    await expect(dueTh).toHaveAttribute('aria-sort', 'descending');
    expect(await rowIds()).toEqual(['ENG-10', 'ENG-11', 'ENG-12', 'ENG-2', 'ENG-99']);

    // 4. Reload persists active sort
    await page.reload();
    await expect(dueTh).toHaveAttribute('aria-sort', 'descending');
    await page.locator('button[data-collapse-toggle="ENG-10"]').click();
    expect(await rowIds()).toEqual(['ENG-10', 'ENG-11', 'ENG-12', 'ENG-2', 'ENG-99']);

    // 5. Click Due header 3rd time -> clears sort back to default order
    await dueTrigger.click();
    await expect(dueTh).toHaveAttribute('aria-sort', 'none');

    // 6. Click ID header -> natural numeric sort (ENG-2 before ENG-10)
    const idTh = page.locator('th[data-column-key="id"]');
    await page.locator('[data-sort-trigger="id"]').click();
    await expect(idTh).toHaveAttribute('aria-sort', 'ascending');
    expect(await rowIds()).toEqual(['ENG-2', 'ENG-10', 'ENG-11', 'ENG-12', 'ENG-99']);

    // 7. Hiding the sorted column (ID) clears active sort
    await page.getByRole('button', { name: 'Choose columns' }).click();
    const picker = page.getByRole('group', { name: 'Columns' });
    await picker.getByRole('checkbox', { name: 'Issue ID' }).uncheck();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-reorder-grip="ENG-2"]')).not.toHaveAttribute('data-disabled', 'true');

    expect(errors).toEqual([]);
  });

  test('stacks multi-column sort via Shift+Click and edits, reorders, persists, and clears rules via Sort Builder (IT-296)', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Multi-Sort Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Multi-Sort Project',
            startDate: isoOffsetDays(-10),
            targetDate: null,
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-1',
                title: 'High late',
                description: startTagOffsetDays(1),
                dueDate: isoOffsetDays(20),
                priority: 2,
                assignee: { name: 'Bob' },
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-2',
                title: 'High early',
                description: startTagOffsetDays(1),
                dueDate: isoOffsetDays(5),
                priority: 2,
                assignee: { name: 'Alice' },
              }),
              gqlIssue({
                id: 'uuid-3',
                identifier: 'ENG-3',
                title: 'Urgent middle',
                description: startTagOffsetDays(1),
                dueDate: isoOffsetDays(12),
                priority: 1,
                assignee: { name: 'Charlie' },
              }),
              gqlIssue({
                id: 'uuid-4',
                identifier: 'ENG-4',
                title: 'Unscheduled high',
                priority: 2,
                assignee: { name: 'Dana' },
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              { id: 'uuid-1', identifier: 'ENG-1', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-2', identifier: 'ENG-2', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-3', identifier: 'ENG-3', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-4', identifier: 'ENG-4', relations: { nodes: [] }, children: { nodes: [] } },
            ],
          },
        }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        }),
      },
    });

    await page.goto('/app');
    const rowIds = () =>
      page
        .locator('tbody tr[data-task-id]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-task-id') ?? ''));

    await expect(page.locator('tr[data-task-id="ENG-1"]')).toBeVisible();

    // Enable Priority column via ColumnPicker so we can Shift+Click Priority + Due
    await page.getByRole('button', { name: 'Choose columns' }).click();
    const picker = page.getByRole('group', { name: 'Columns' });
    await picker.getByRole('checkbox', { name: 'Priority' }).check();
    await page.keyboard.press('Escape');

    // 1. Click Priority -> single sort (no priority badge yet), then Shift+Click Due -> multi-sort badges 1 & 2
    const prioTrigger = page.locator('[data-sort-trigger="priority"]');
    const dueTrigger = page.locator('[data-sort-trigger="due"]');
    await prioTrigger.click();
    await expect(prioTrigger.locator('[data-sort-priority]')).toHaveCount(0);

    await dueTrigger.click({ modifiers: ['Shift'] });
    await expect(prioTrigger.locator('[data-sort-priority="1"]')).toHaveText('1');
    await expect(dueTrigger.locator('[data-sort-priority="2"]')).toHaveText('2');
    // Priority asc (Urgent ENG-3, then High: ENG-2 due+5, ENG-1 due+20, ENG-4 unscheduled last)
    expect(await rowIds()).toEqual(['ENG-3', 'ENG-2', 'ENG-1', 'ENG-4']);

    // Header chip reflects active multi-sort (and FilterBar remains collapsed at 0px height)
    const header = page.locator('header');
    const sortChip = header.getByTestId('sort-builder-trigger');
    await expect(sortChip).toContainText('Sorted: Priority ↑, Due ↑');
    expect((await page.getByTestId('filter-bar').boundingBox())?.height).toBe(0);

    // 2. Shift+Click Due again -> flips Due to descending in place while keeping Priority 1 & Due 2
    await dueTrigger.click({ modifiers: ['Shift'] });
    await expect(dueTrigger.locator('[data-sort-priority="2"]')).toHaveText('2');
    await expect(sortChip).toContainText('Sorted: Priority ↑, Due ↓');
    expect(await rowIds()).toEqual(['ENG-3', 'ENG-1', 'ENG-2', 'ENG-4']);

    // 3. Open Sort Builder popover -> reorder level 2 (Due ↓) above level 1 (Priority ↑)
    await sortChip.click();
    const builder = page.getByRole('dialog', { name: 'Sort schedule' });
    await expect(builder).toBeVisible();
    await builder.getByRole('button', { name: 'Move level 2 up' }).click();
    await expect(dueTrigger.locator('[data-sort-priority="1"]')).toHaveText('1');
    await expect(prioTrigger.locator('[data-sort-priority="2"]')).toHaveText('2');
    // Due desc first: ENG-1 (+20), ENG-3 (+12), ENG-2 (+5), ENG-4 (unscheduled still last)
    expect(await rowIds()).toEqual(['ENG-1', 'ENG-3', 'ENG-2', 'ENG-4']);

    // Add a 3rd sort level via "+ Add sort level", then flip its direction, then remove it
    await builder.getByRole('button', { name: '+ Add sort level' }).click();
    await expect(builder.locator('[data-sort-rule]')).toHaveCount(3);
    await builder.getByRole('button', { name: 'Remove level 3' }).click();
    await expect(builder.locator('[data-sort-rule]')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(builder).toHaveCount(0);

    // 4. Reload persists multi-column sort rules & badges
    await page.reload();
    await expect(dueTrigger.locator('[data-sort-priority="1"]')).toHaveText('1');
    await expect(prioTrigger.locator('[data-sort-priority="2"]')).toHaveText('2');
    expect(await rowIds()).toEqual(['ENG-1', 'ENG-3', 'ENG-2', 'ENG-4']);

    // 5. Quick clear × chip clears all sort rules
    await page.getByTestId('clear-sort-chip').click();
    await expect(page.getByTestId('sort-builder-trigger')).toHaveText('Sort');
    await expect(page.locator('[data-sort-priority]')).toHaveCount(0);
    await expect(page.locator('th[data-column-key="due"]')).toHaveAttribute('aria-sort', 'none');

    expect(errors).toEqual([]);
  });

  test('freezes up to a selected column via header context menu, unfreezes, resets to auto, and persists across reload', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            targetDate: isoOffsetDays(60),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Design valve manifold',
                description: `${startTagOffsetDays(-2)}\nManifold details`,
                dueDate: isoOffsetDays(5),
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        }),
      },
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();

    // Right-click Assignee header -> Freeze up to "Assignee"
    const assigneeTh = page.locator('th[data-column-key="assignee"]');
    await assigneeTh.click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Assignee column options' });
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitemcheckbox', { name: /Freeze up to .*Assignee/ }).click();
    await expect(menu).toHaveCount(0);

    await expect(page.locator('th[data-column-key="id"]')).toHaveAttribute('data-frozen', 'true');
    await expect(page.locator('th[data-column-key="task"]')).toHaveAttribute('data-frozen', 'true');
    await expect(assigneeTh).toHaveAttribute('data-frozen', 'true');
    await expect(assigneeTh).toHaveAttribute('data-frozen-edge', 'true');
    await expect(page.locator('th[data-column-key="status"]')).not.toHaveAttribute('data-frozen');
    await expect(page.locator('th[data-column-key="due"]')).not.toHaveAttribute('data-frozen');
    await expect(page.locator('tr[data-task-id="ENG-101"] td[data-column-key="assignee"]')).toHaveAttribute(
      'data-frozen-edge',
      'true',
    );

    // Reload -> custom freeze boundary persists
    await page.reload();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('th[data-column-key="assignee"]')).toHaveAttribute('data-frozen-edge', 'true');
    await expect(page.locator('th[data-column-key="status"]')).not.toHaveAttribute('data-frozen');

    // Re-open -> Unfreeze columns -> persists across reload
    await page.locator('th[data-column-key="assignee"]').click({ button: 'right' });
    const menu2 = page.getByRole('menu', { name: 'Assignee column options' });
    await expect(menu2.getByRole('menuitemcheckbox', { name: /Freeze up to .*Assignee/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await menu2.getByRole('menuitemcheckbox', { name: 'Unfreeze columns' }).click();
    for (const col of ['id', 'task', 'assignee', 'status', 'due']) {
      await expect(page.locator(`th[data-column-key="${col}"]`)).not.toHaveAttribute('data-frozen');
    }

    await page.reload();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('th[data-column-key="id"]')).not.toHaveAttribute('data-frozen');

    // Reset freeze to auto -> restores all default frozen columns
    await page.locator('th[data-column-key="task"]').click({ button: 'right' });
    const menu3 = page.getByRole('menu', { name: 'Issue column options' });
    await expect(menu3.getByRole('menuitemcheckbox', { name: 'Unfreeze columns' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await menu3.getByRole('menuitemcheckbox', { name: 'Reset freeze to auto' }).click();
    await expect(page.locator('th[data-column-key="due"]')).toHaveAttribute('data-frozen', 'true');
    await expect(page.locator('th[data-column-key="due"]')).toHaveAttribute('data-frozen-edge', 'true');

    expect(errors).toEqual([]);
  });

  test('autosizes individual and all visible columns via divider double-click and header context menu, persisting across reload (IT-277)', async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            issues: [
              gqlIssue({
                id: 'u-1',
                identifier: 'ENG-101',
                title: 'Long aerospace valve manifold thermal qualification test task',
                dueDate: isoOffsetDays(4),
                assignee: { id: 'usr-1', name: 'Alexandria Montgomery' },
              }),
              gqlIssue({
                id: 'u-2',
                identifier: 'ENG-102',
                title: 'Short',
                dueDate: isoOffsetDays(6),
                assignee: { id: 'usr-2', name: 'Bo' },
              }),
            ],
          }),
        relations: () => ({ issues: { nodes: [] } }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        }),
      },
    });
    await page.goto('/app');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();

    const taskHeader = page.locator('th[data-column-key="task"]');
    const assigneeHeader = page.locator('th[data-column-key="assignee"]');
    const taskBefore = await taskHeader.boundingBox();
    const assigneeBefore = await assigneeHeader.boundingBox();
    expect(taskBefore).not.toBeNull();
    expect(assigneeBefore).not.toBeNull();
    if (!taskBefore || !assigneeBefore) return;

    // 1. Double-click Issue resize divider -> widens Issue column to fit long title
    await page.locator('[data-column-resize="task"]').dblclick();
    await expect.poll(async () => (await taskHeader.boundingBox())?.width ?? 0).toBeGreaterThan(taskBefore.width + 40);
    const taskAfterDblClick = await taskHeader.boundingBox();
    expect(taskAfterDblClick).not.toBeNull();
    if (!taskAfterDblClick) return;

    // 2. Context menu "Autosize all columns" -> fits Assignee to "Alexandria Montgomery"
    await assigneeHeader.click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Assignee column options' });
    await expect(menu.getByRole('menuitem', { name: /Autosize .*Assignee/ })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Autosize all columns' }).click();

    await expect
      .poll(async () => (await assigneeHeader.boundingBox())?.width ?? 0)
      .toBeGreaterThan(assigneeBefore.width + 15);
    const assigneeAfterAll = await assigneeHeader.boundingBox();
    expect(assigneeAfterAll).not.toBeNull();
    if (!assigneeAfterAll) return;

    // 3. Autosized widths persist across reload
    await page.reload();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    expect((await taskHeader.boundingBox())?.width).toBeCloseTo(taskAfterDblClick.width, 0);
    expect((await assigneeHeader.boundingBox())?.width).toBeCloseTo(assigneeAfterAll.width, 0);

    expect(errors).toEqual([]);
  });

  test('displays enriched Linear metadata and formatted Markdown without comments in DetailPanel (IT-294)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await bootApp(page);

    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        viewer: () => ({ viewer: { id: 'user-1', name: 'Andrew Phillips' } }),
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } }),
        projectDirectory: () => ({ projects: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        workflowStates: () => ({
          team: { states: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] } },
        }),
        project: () =>
          gqlProject({
            name: 'Demo Project',
            targetDate: isoOffsetDays(14),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Inspect manifold pressure',
                description:
                  '## Checks\n\n- Verify **relief valve** at `280 bar`\n- See [Linear Spec](https://linear.app/docs)',
                dueDate: isoOffsetDays(5),
                estimate: 5,
                createdAt: '2026-05-01T00:00:00Z',
                updatedAt: '2026-05-04T00:00:00Z',
                team: { id: 'team-1', name: 'Engineering', key: 'ENG' },
                cycle: { id: 'cyc-24', name: 'Cycle 24', number: 24, startsAt: '2026-05-01', endsAt: '2026-05-14' },
                projectMilestone: { id: 'ms-1', name: 'Ops Beta', targetDate: '2026-05-20' },
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'ENG-101',
                labels: { nodes: [{ id: 'lbl-1', name: 'Safety', color: '#ef4444' }] },
                relations: { nodes: [] },
                children: { nodes: [] },
              },
            ],
          },
        }),
        scheduleComments: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                updatedAt: '2026-05-04T00:00:00Z',
                comments: { nodes: [] },
              },
            ],
          },
        }),
      },
    });

    await page.goto('/app');
    await page.locator('[data-task-title="ENG-101"]').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Engineering');
    await expect(dialog).toContainText('Safety');
    await expect(dialog).toContainText('Cycle 24');
    await expect(dialog).toContainText('Ops Beta');
    await expect(dialog).toContainText('5 pts');
    await expect(dialog.locator('strong')).toHaveText('relief valve');
    await expect(dialog.locator('code')).toHaveText('280 bar');
    await expect(dialog.locator('a', { hasText: 'Linear Spec' })).toHaveAttribute('href', 'https://linear.app/docs');
    await expect(dialog).toContainText('Created May 1, 2026');
    await expect(dialog).toContainText('Updated May 4, 2026');
    await expect(dialog).not.toContainText('Comments');

    expect(errors).toEqual([]);
  });
});
