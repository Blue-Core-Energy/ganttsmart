import { expect, test } from '@playwright/test';
import {
  blockFonts,
  bootApp,
  createScheduleMock,
  gqlIssue,
  gqlProject,
  isoOffsetDays,
  mockLinearGraphql,
  mockSubtaskProject,
  startTagOffsetDays,
  trackErrors,
} from './helpers/index.js';

let defaultScheduleMock = createScheduleMock();

test.describe('GanttSmart GCP app', () => {
  test.beforeEach(async ({ page }) => {
    defaultScheduleMock = createScheduleMock();
    await blockFonts(page);
  });

  test('routes crossing dependency arrows cleanly with orthogonal columns and no jump-hops', async ({ page }) => {
    const errors = trackErrors(page);

    const issue = (n: number, start: number, due: number) =>
      gqlIssue({
        id: `uuid-hop-${n}`,
        identifier: `HOP-${n}`,
        title: `Hop task ${n}`,
        description: `${startTagOffsetDays(start)}\nDetails`,
        dueDate: isoOffsetDays(due),
        priority: 3,
        state: { name: 'Todo', type: 'unstarted' },
      });

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Hop Roadmap' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Hop Roadmap',
            startDate: isoOffsetDays(-14),
            targetDate: isoOffsetDays(30),
            issues: [issue(1, -8, 8), issue(2, -8, 2), issue(3, 12, 16), issue(4, 12, 16)],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-hop-1',
                identifier: 'HOP-1',
                relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'HOP-4' } }] },
                children: { nodes: [] },
              },
              {
                id: 'uuid-hop-2',
                identifier: 'HOP-2',
                relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'HOP-3' } }] },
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

    const exportTarget = page.locator('#gantt-export-target');
    const rows = exportTarget.locator('tbody tr[data-task-id]');
    await expect(rows).toHaveCount(4);
    const ids = await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-task-id')));
    // Rows sort by due date, so the earlier-ending HOP-2 sits above HOP-1
    expect(ids).toEqual(['HOP-2', 'HOP-1', 'HOP-3', 'HOP-4']);

    const arrow1 = exportTarget.locator('svg path[data-arrow-source="HOP-1"][data-arrow-target="HOP-4"]');
    const arrow2 = exportTarget.locator('svg path[data-arrow-source="HOP-2"][data-arrow-target="HOP-3"]');
    await expect(arrow1).toHaveCount(1);
    await expect(arrow2).toHaveCount(1);

    // Smartsheet v3: orthogonal rounded elbows with no PCB jump-hop arcs or solder junction dots
    await expect(arrow1).not.toHaveAttribute('d', /A /);
    await expect(arrow2).not.toHaveAttribute('d', /A /);
    await expect(arrow1).toHaveAttribute('d', /Q /);
    await expect(arrow2).toHaveAttribute('d', /Q /);
    await expect(exportTarget.locator('svg circle[data-arrow-junction]')).toHaveCount(0);

    // Obstacle avoidance: HOP-2 -> HOP-3 picks a vertical column clear of HOP-1's bar
    const chartBox = await page.getByTestId('gantt-chart-body').boundingBox();
    const hop1BarBox = await page.locator('[data-task-bar="HOP-1"]').boundingBox();
    expect(chartBox).not.toBeNull();
    expect(hop1BarBox).not.toBeNull();
    if (!chartBox || !hop1BarBox) return;
    const hop1Right = hop1BarBox.x + hop1BarBox.width - chartBox.x;
    const arrow2D = (await arrow2.getAttribute('d')) ?? '';
    const arrow2VMatch = arrow2D.match(/V\s+([-\d.]+)/);
    expect(arrow2VMatch).not.toBeNull();
    const arrow2TurnMatch = arrow2D.match(/Q\s+([-\d.]+)\s/);
    expect(arrow2TurnMatch).not.toBeNull();
    const arrow2TurnX = Number(arrow2TurnMatch?.[1]);
    expect(arrow2TurnX).toBeGreaterThan(hop1Right);

    // Click hit target follows the same path as the visual stem
    const arrow1D = (await arrow1.getAttribute('d')) ?? '';
    await expect(exportTarget.locator('svg path[data-arrow-hit-target="HOP-1->HOP-4"]')).toHaveAttribute('d', arrow1D);

    expect(errors).toEqual([]);
  });

  test('renders cross-project dependency ghost rows inline, flags violations, supports reordering, write mode, and project jump', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const stateUpdates: Array<{ id: string; stateId: string }> = [];

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        externalProjectMilestones: () => ({
          projects: {
            nodes: [
              {
                id: 'proj-2',
                startDate: isoOffsetDays(-5),
                targetDate: isoOffsetDays(20),
                projectMilestones: {
                  nodes: [
                    {
                      id: 'ms-ctrl-1',
                      name: 'PLC Freeze',
                      description: 'Control cabinet freeze',
                      targetDate: isoOffsetDays(8),
                      sortOrder: 1,
                      createdAt: '2026-01-01T00:00:00Z',
                      updatedAt: '2026-01-01T00:00:00Z',
                    },
                  ],
                },
              },
            ],
          },
        }),
        projects: () => ({
          projects: {
            nodes: [
              { id: 'proj-1', name: 'Commissioning' },
              { id: 'proj-2', name: 'Controls' },
            ],
          },
        }),
        externalLinks: () => ({
          project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
        }),
        project: ({ variables }) => {
          if (variables['id'] === 'proj-2') {
            return gqlProject({
              name: 'Controls',
              startDate: isoOffsetDays(-5),
              targetDate: isoOffsetDays(20),
              issues: [
                gqlIssue({
                  id: 'uuid-ctrl-42',
                  identifier: 'CTRL-42',
                  title: 'Wire PLC cabinet',
                  description: `${startTagOffsetDays(-3)}\nPLC cabinet wiring`,
                  dueDate: isoOffsetDays(6),
                  priority: 1,
                  assignee: { name: 'Carol Vance' },
                  team: { id: 'team-ctrl' },
                }),
              ],
            });
          }

          return gqlProject({
            name: 'Commissioning',
            startDate: isoOffsetDays(-5),
            targetDate: isoOffsetDays(20),
            issues: [
              gqlIssue({
                id: 'uuid-comm-1',
                identifier: 'COMM-101',
                title: 'Run commissioning loop check',
                description: `${startTagOffsetDays(2)}\nLoop check details`,
                dueDate: isoOffsetDays(10),
                state: { name: 'Todo', type: 'unstarted' },
                team: { id: 'team-comm' },
              }),
            ],
          });
        },
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-comm-1',
                identifier: 'COMM-101',
                relations: {
                  nodes: [
                    {
                      type: 'blocked_by',
                      relatedIssue: {
                        id: 'uuid-ctrl-42',
                        identifier: 'CTRL-42',
                        title: 'Wire PLC cabinet',
                        description: `${startTagOffsetDays(-3)}\nPLC cabinet wiring`,
                        dueDate: isoOffsetDays(6),
                        url: 'https://linear.app/bluecoreenergy/issue/CTRL-42',
                        priority: 1,
                        completedAt: null,
                        canceledAt: null,
                        state: { name: 'In Progress', type: 'started' },
                        assignee: { name: 'Carol Vance' },
                        team: { id: 'team-ctrl' },
                        project: { id: 'proj-2', name: 'Controls', targetDate: isoOffsetDays(20) },
                      },
                    },
                  ],
                },
                children: { nodes: [] },
              },
            ],
          },
        }),
        workflowStates: ({ variables }) => ({
          workflowStates: {
            nodes:
              variables['teamId'] === 'team-ctrl'
                ? [
                    { id: 'ctrl-todo', name: 'Todo', type: 'unstarted', position: 0 },
                    { id: 'ctrl-prog', name: 'In Progress', type: 'started', position: 1 },
                    { id: 'ctrl-done', name: 'Done', type: 'completed', position: 2 },
                  ]
                : [
                    { id: 'comm-todo', name: 'Todo', type: 'unstarted', position: 0 },
                    { id: 'comm-done', name: 'Done', type: 'completed', position: 1 },
                  ],
          },
        }),
        issueUpdate: ({ variables }) => {
          stateUpdates.push({
            id: typeof variables['id'] === 'string' ? variables['id'] : '',
            stateId: typeof variables['stateId'] === 'string' ? variables['stateId'] : '',
          });
          return { issueUpdate: { success: true } };
        },
      },
    });

    await page.goto('/app');

    // 1. Grouped by project: top milestone row is hidden, project summary rows show span & milestones,
    // primary project (COMM-101) comes first and Controls (CTRL-42) follows without inline project pill
    await expect(page.locator('tr[data-milestone-row]')).toHaveCount(0);
    await expect(page.locator('tr[data-project-group="proj-1"]')).toContainText('Commissioning');
    await expect(page.locator('tr[data-project-group="proj-2"]')).toContainText('Controls');
    await expect(page.locator('[data-project-summary-bar="proj-1"]')).toBeVisible();
    await expect(page.locator('[data-project-summary-bar="proj-2"]')).toBeVisible();
    await expect(page.locator('[data-milestone-diamond="ms-ctrl-1"]')).toBeVisible();
    await expect(page.locator('[data-external-project-jump]')).toHaveCount(0);

    const rows = page.locator('#gantt-export-target tbody tr[data-task-id]');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toHaveAttribute('data-task-id', 'COMM-101');
    await expect(rows.nth(1)).toHaveAttribute('data-task-id', 'CTRL-42');
    await expect(rows.nth(1)).toHaveAttribute('data-external-task', 'true');

    // Cross-project SVG arrow connects CTRL-42 -> COMM-101 (flagged as violated because COMM-101 starts +2d <= CTRL-42 due +6d)
    const crossArrow = page.locator('svg path[data-arrow-source="CTRL-42"][data-arrow-target="COMM-101"]');
    await expect(crossArrow).toHaveCount(1);
    await expect(crossArrow).toHaveAttribute('data-cross-project', 'true');
    // Violated cross-project arrows keep their own color and explicit arrowhead, and route with rounded elbows
    await expect(crossArrow).toHaveAttribute('stroke', '#f97316');
    await expect(crossArrow).not.toHaveAttribute('marker-end');
    await expect(page.locator('svg path[data-arrow-head="CTRL-42->COMM-101"]')).toHaveAttribute('fill', '#f97316');
    await expect(crossArrow).toHaveAttribute('d', /^M[-\d\s.HVQA,]+$/);

    // Collapsing a project group hides its rows and rolls the cross-project arrow onto the project summary bar
    await page.locator('[data-project-group-toggle="proj-2"]').click();
    await expect(page.locator('tr[data-task-id="CTRL-42"]')).toHaveCount(0);
    const rolledUpArrow = page.locator(
      'svg path[data-arrow-source="project-group:proj-2"][data-arrow-target="COMM-101"]',
    );
    await expect(rolledUpArrow).toHaveCount(1);
    await expect(rolledUpArrow).toHaveAttribute('stroke', '#f97316');
    await page.locator('[data-project-group-toggle="proj-2"]').click();
    await expect(page.locator('tr[data-task-id="CTRL-42"]')).toBeVisible();

    // 2. Ghost row is read-only by default (status bubble is a static span, not a button)
    await expect(page.locator('button[data-status-bubble="CTRL-42"]')).toHaveCount(0);
    await expect(page.locator('span[data-status-bubble="CTRL-42"]')).toBeVisible();
    // ...and so are its status, assignee, and title cells: no dropdown triggers, no inline rename
    await expect(page.locator('[data-status-cell="CTRL-42"]')).toHaveCount(0);
    await expect(page.locator('[data-assignee-cell="CTRL-42"]')).toHaveCount(0);
    await expect(page.locator('[data-rename-title="CTRL-42"]')).toHaveCount(0);
    await page.locator('tr[data-task-id="CTRL-42"]').focus();
    await page.keyboard.press('F2');
    await expect(page.locator('input[data-inline-edit="title"]')).toHaveCount(0);
    // Clicking the external issue name still opens DetailPanel in read-only mode
    await page.locator('[data-task-title="CTRL-42"]').click();
    await expect(page.getByText('PLC cabinet wiring')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('PLC cabinet wiring')).toHaveCount(0);
    // A local row in the same table stays editable
    await expect(page.locator('[data-status-cell="COMM-101"]')).toBeVisible();

    // 3. Reordering cannot cross project group boundaries (Alt+ArrowUp on CTRL-42 stops at Controls header)
    await rows.nth(1).focus();
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(rows.nth(0)).toHaveAttribute('data-task-id', 'COMM-101');
    await expect(rows.nth(1)).toHaveAttribute('data-task-id', 'CTRL-42');

    // 4. Activating write mode ("Edit external") makes CTRL-42 directly editable inline
    const editExternalBtn = page.getByRole('button', { name: 'Edit external' });
    await editExternalBtn.click();
    await expect(page.getByRole('button', { name: 'Editing external' })).toHaveAttribute('aria-pressed', 'true');

    await expect(page.locator('[data-status-cell="CTRL-42"]')).toBeVisible();
    await expect(page.locator('[data-assignee-cell="CTRL-42"]')).toBeVisible();
    const ctrlBubbleBtn = page.locator('button[data-status-bubble="CTRL-42"]');
    await expect(ctrlBubbleBtn).toBeVisible();
    await ctrlBubbleBtn.click();
    const ctrlMenu = page.locator('[data-inline-menu="Status for CTRL-42"]');
    await expect(ctrlMenu).toBeVisible();
    await ctrlMenu.getByRole('option', { name: 'Done' }).click();
    await expect(page.getByText('Status → Done')).toBeVisible();
    expect(stateUpdates).toEqual([{ id: 'uuid-ctrl-42', stateId: 'ctrl-done' }]);

    // Regression: dragging an external bar while unlocked and then locking must still allow opening DetailPanel on click
    const ctrlBar = page.locator('[data-task-bar="CTRL-42"]');
    const ctrlBarBox = await ctrlBar.boundingBox();
    expect(ctrlBarBox).not.toBeNull();
    if (!ctrlBarBox) return;
    await page.mouse.move(ctrlBarBox.x + ctrlBarBox.width / 2, ctrlBarBox.y + ctrlBarBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(ctrlBarBox.x + ctrlBarBox.width / 2 + 12, ctrlBarBox.y - 30);
    await page.mouse.up();
    await page.getByRole('button', { name: 'Editing external' }).click();
    await expect(page.getByRole('button', { name: 'Edit external' })).toBeVisible();
    await ctrlBar.click();
    await expect(page.getByText('PLC cabinet wiring')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('PLC cabinet wiring')).toHaveCount(0);

    // 5. Cross-project toggle hides external rows and restores single-project flat table + top Milestones row
    const crossProjectToggle = page.getByTestId('filter-bar').getByRole('button', { name: /Cross-project/ });
    await crossProjectToggle.click();
    await expect(page.locator('tr[data-task-id="CTRL-42"]')).toHaveCount(0);
    await expect(page.locator('tr[data-project-group]')).toHaveCount(0);
    await expect(page.locator('tr[data-milestone-row]')).toHaveCount(1);
    await crossProjectToggle.click();
    await expect(page.locator('tr[data-task-id="CTRL-42"]')).toBeVisible();
    await expect(page.locator('tr[data-project-group]')).toHaveCount(2);

    // 6. Opening DetailPanel on CTRL-42 offers "Open Controls" to jump directly to Controls (proj-2)
    await page.locator('[data-task-bar="CTRL-42"]').click();
    await page.getByRole('button', { name: 'Open Controls' }).click();
    await expect(page).toHaveURL(/\/app\?project=proj-2$/);
    await expect(page.locator('tr[data-task-id="CTRL-42"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="CTRL-42"]')).not.toHaveAttribute('data-external-task', 'true');

    expect(errors).toEqual([]);
  });

  test('groups sub-issues under their parent row and indents them by depth', async ({ page }) => {
    const errors = trackErrors(page);
    await mockSubtaskProject(page);
    await page.goto('/app');

    // Selected level - 1: direct issues start visible (3 rows), sub-issues collapsed by default
    const rows = page.locator('tr[data-task-id]');
    await expect(rows).toHaveCount(3);
    await expect(page.locator('[data-collapse-toggle="ENG-200"]')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-collapse-toggle="ENG-200"]')).toHaveAccessibleName(
      'Expand 2 sub-issues of ENG-200',
    );

    // Expanding ENG-200 and ENG-201 reveals children and grandchild grouped under ENG-200
    await page.locator('[data-collapse-toggle="ENG-200"]').click();
    await expect(page.locator('[data-collapse-toggle="ENG-201"]')).toHaveAttribute('aria-expanded', 'false');
    await page.locator('[data-collapse-toggle="ENG-201"]').click();

    await expect(rows).toHaveCount(6);
    const order = () => rows.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset['taskId']));
    await expect.poll(order).toEqual(['ENG-220', 'ENG-200', 'ENG-201', 'ENG-203', 'ENG-202', 'ENG-210']);
    await expect(page.locator('tr[data-task-id="ENG-200"]')).toHaveAttribute('data-task-depth', '0');
    await expect(page.locator('tr[data-task-id="ENG-201"]')).toHaveAttribute('data-task-depth', '1');
    await expect(page.locator('tr[data-task-id="ENG-203"]')).toHaveAttribute('data-task-depth', '2');
    await expect(page.locator('tr[data-task-id="ENG-202"]')).toHaveAttribute('data-task-depth', '1');
    await expect(page.locator('tr[data-task-id="ENG-210"]')).toHaveAttribute('data-task-depth', '0');

    // Each level is indented further to the right in the task column
    // Measured on the tree gutter, the first thing rendered inside the indented container
    const idX = async (id: string) => {
      const box = await page
        .locator(`tr[data-task-id="${id}"] td[data-column-key="task"] [data-task-indent] > :first-child`)
        .boundingBox();
      if (!box) throw new Error(`Missing box for ${id}`);
      return box.x;
    };
    const [x200, x201, x203, x202, x210] = [
      await idX('ENG-200'),
      await idX('ENG-201'),
      await idX('ENG-203'),
      await idX('ENG-202'),
      await idX('ENG-210'),
    ];
    expect(x201).toBeGreaterThanOrEqual(x200 + 17);
    expect(x203).toBeGreaterThanOrEqual(x201 + 17);
    expect(x202).toBeCloseTo(x201, 0);
    expect(x210).toBeCloseTo(x200, 0);

    await expect(page.locator('tr[data-task-id] [data-collapse-toggle]')).toHaveCount(2);
    await expect(page.locator('[data-collapse-toggle="ENG-200"]')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('[data-collapse-toggle="ENG-201"]')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('[data-collapse-toggle="ENG-200"]')).toHaveAccessibleName(
      'Collapse 2 sub-issues of ENG-200',
    );

    expect(errors).toEqual([]);
  });

  test('collapses and expands a parent without opening the detail panel, and defaults collapsed on reload', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await mockSubtaskProject(page);
    await page.goto('/app');

    const toggle = page.locator('[data-collapse-toggle="ENG-200"]');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveAccessibleName('Expand 2 sub-issues of ENG-200');
    await expect(page.locator('tr[data-task-id]')).toHaveCount(3);
    await expect(page.locator('[data-task-bar="ENG-202"]')).toHaveCount(0);

    // Expanding ENG-200 reveals its direct sub-issues (with ENG-201 still collapsed)
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveAccessibleName('Collapse 2 sub-issues of ENG-200');
    await expect(page.locator('[data-task-bar="ENG-202"]')).toBeVisible();
    await expect(page.locator('[data-collapse-toggle="ENG-201"]')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('tr[data-task-id="ENG-203"]')).toHaveCount(0);
    // Clicking the chevron neither opens the detail panel nor starts anything else
    await expect(page.getByText('Valve program details')).toHaveCount(0);

    // Expanding ENG-201 reveals grandchild ENG-203
    await page.locator('[data-collapse-toggle="ENG-201"]').click();
    await expect(page.locator('[data-task-bar="ENG-203"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id]')).toHaveCount(6);

    // Collapsing ENG-200 hides the whole subtree including grandchild
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    for (const id of ['ENG-201', 'ENG-202', 'ENG-203']) {
      await expect(page.locator(`tr[data-task-id="${id}"]`)).toHaveCount(0);
      await expect(page.locator(`[data-task-bar="${id}"]`)).toHaveCount(0);
    }
    await expect(page.locator('tr[data-task-id="ENG-200"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id]')).toHaveCount(3);

    // Reload resets to selected-level-1 default collapse
    await page.reload();
    await expect(page.locator('tr[data-task-id="ENG-200"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id]')).toHaveCount(3);
    await expect(page.locator('[data-collapse-toggle="ENG-200"]')).toHaveAttribute('aria-expanded', 'false');

    // Opening a bar opens detail panel; keyboard Enter on chevron toggles without opening detail panel
    await page.locator('[data-task-bar="ENG-200"]').click();
    await expect(page.getByText('Valve program details')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Valve program details')).toHaveCount(0);
    const collapseToggle = page.locator('[data-collapse-toggle="ENG-200"]');
    await collapseToggle.focus();
    await expect(collapseToggle).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('tr[data-task-id="ENG-201"]')).toBeVisible();
    await expect(page.getByText('Valve program details')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('rolls dependency arrows up to a collapsed parent bar', async ({ page }) => {
    const errors = trackErrors(page);
    await mockSubtaskProject(page);
    await page.goto('/app');

    const arrow = (from: string, to: string) =>
      page.locator(`svg path[data-arrow-source="${from}"][data-arrow-target="${to}"]`);
    const allArrows = page.locator('svg path[data-arrow-source]');

    // Default collapsed: both children's arrows roll up into one ENG-200 -> ENG-210 arrow
    await expect(arrow('ENG-200', 'ENG-210')).toHaveCount(1);
    await expect(allArrows).toHaveCount(1);
    await expect(arrow('ENG-201', 'ENG-210')).toHaveCount(0);

    // The rolled-up arrow leaves the parent bar's right edge and enters the overlapping target bar's top edge 3px clear
    const chartBox = await page.getByTestId('gantt-chart-body').boundingBox();
    const parentBox = await page.locator('[data-task-bar="ENG-200"]').boundingBox();
    const targetBox = await page.locator('[data-task-bar="ENG-210"]').boundingBox();
    expect(chartBox).not.toBeNull();
    expect(parentBox).not.toBeNull();
    expect(targetBox).not.toBeNull();
    if (!chartBox || !parentBox || !targetBox) return;
    const coords = ((await arrow('ENG-200', 'ENG-210').getAttribute('d')) ?? '').match(/-?[\d.]+/g)?.map(Number) ?? [];
    const [startX, startY] = coords;
    const headCoords =
      ((await page.locator('svg path[data-arrow-head="ENG-200->ENG-210"]').getAttribute('d')) ?? '')
        .match(/-?[\d.]+/g)
        ?.map(Number) ?? [];
    const headTipX = headCoords[2];
    const headTipY = headCoords[3];
    const parentRight = parentBox.x + parentBox.width - chartBox.x;
    const targetLeft = targetBox.x - chartBox.x;
    const targetRight = targetLeft + targetBox.width;
    expect(startX).toBeCloseTo(parentRight, 0);
    expect(startY).toBeCloseTo(parentBox.y + parentBox.height / 2 - chartBox.y, 0);
    expect(headTipX).toBeGreaterThanOrEqual(targetLeft + 8);
    expect(headTipX).toBeLessThanOrEqual(targetRight - 8);
    expect(headTipX).toBeCloseTo(parentRight + 10, 0);
    expect(headTipY).toBeCloseTo(targetBox.y - chartBox.y - 3, 0);

    // Expanding ENG-200 restores the individual arrows
    await page.locator('[data-collapse-toggle="ENG-200"]').click();
    await expect(arrow('ENG-201', 'ENG-210')).toHaveCount(1);
    await expect(arrow('ENG-202', 'ENG-210')).toHaveCount(1);
    await expect(arrow('ENG-201', 'ENG-202')).toHaveCount(1);
    await expect(arrow('ENG-200', 'ENG-210')).toHaveCount(0);
    await expect(allArrows).toHaveCount(3);

    // Collapsing ENG-200 rolls them back up
    await page.locator('[data-collapse-toggle="ENG-200"]').click();
    await expect(arrow('ENG-200', 'ENG-210')).toHaveCount(1);
    await expect(allArrows).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test('reveals matching sub-issues under collapsed parents while search or filters are active', async ({ page }) => {
    const errors = trackErrors(page);
    await mockSubtaskProject(page);
    await page.goto('/app');

    // Parents start collapsed by default (3 top-level rows)
    await expect(page.locator('tr[data-task-id]')).toHaveCount(3);

    // A search that matches only sub-issues surfaces them even though their parent is collapsed
    await page.getByTestId('search-toggle').click();
    const search = page.getByPlaceholder('Search tasks…');
    await search.fill('needle');
    await expect(page.locator('tr[data-task-id]')).toHaveCount(2);
    await expect(page.locator('[data-task-bar="ENG-202"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-203"]')).toBeVisible();
    // Their parents are filtered out, so they read as top-level rows instead of dangling under nothing
    await expect(page.locator('tr[data-task-id="ENG-202"]')).toHaveAttribute('data-task-depth', '0');
    await expect(page.locator('tr[data-task-id="ENG-203"]')).toHaveAttribute('data-task-depth', '0');
    await expect(page.locator('tr[data-task-id="ENG-200"]')).toHaveCount(0);

    // When parent and sub-issues all match, the collapsed parent is forced open and its chevron is inert
    await search.fill('valve');
    const parentToggle = page.locator('[data-collapse-toggle="ENG-200"]');
    await expect(page.locator('tr[data-task-id]')).toHaveCount(3);
    await expect(page.locator('[data-task-bar="ENG-201"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-202"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="ENG-201"]')).toHaveAttribute('data-task-depth', '1');
    await expect(parentToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(parentToggle).toBeDisabled();

    // The collapsed state comes back as soon as the search is cleared
    await search.fill('');
    await expect(page.locator('tr[data-task-id]')).toHaveCount(3);
    await expect(page.locator('tr[data-task-id="ENG-201"]')).toHaveCount(0);
    await expect(parentToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(parentToggle).toBeEnabled();

    // Assignee filters count as filters too: Nate's sub-issues show up under the collapsed parent
    await page.getByTestId('column-filter-assignee').click();
    await page.getByRole('option', { name: /Nate Jones/ }).click();
    await expect(page.locator('[data-task-bar="ENG-202"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-203"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-210"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-200"]')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('keeps hierarchy intact when reordering rows with the keyboard', async ({ page }) => {
    const errors = trackErrors(page);
    await mockSubtaskProject(page);
    await page.goto('/app');

    // Expand ENG-200 and ENG-201 so full hierarchy is visible
    await page.locator('[data-collapse-toggle="ENG-200"]').click();
    await page.locator('[data-collapse-toggle="ENG-201"]').click();

    const rows = page.locator('tr[data-task-id]');
    const order = () => rows.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset['taskId']));
    await expect.poll(order).toEqual(['ENG-220', 'ENG-200', 'ENG-201', 'ENG-203', 'ENG-202', 'ENG-210']);

    // A parent moves as a block with its whole subtree, stepping over its own sub-issues
    const row200 = page.locator('tr[data-task-id="ENG-200"]');
    await row200.focus();
    await expect(row200).toBeFocused();
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(order).toEqual(['ENG-220', 'ENG-210', 'ENG-200', 'ENG-201', 'ENG-203', 'ENG-202']);

    // A sub-issue swaps with its sibling and takes its own sub-issues along
    const row201 = page.locator('tr[data-task-id="ENG-201"]');
    await row201.focus();
    await expect(row201).toBeFocused();
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(order).toEqual(['ENG-220', 'ENG-210', 'ENG-200', 'ENG-202', 'ENG-201', 'ENG-203']);

    // A sub-issue can't leave its parent: nothing moves and a toast explains why
    const row202 = page.locator('tr[data-task-id="ENG-202"]');
    await row202.focus();
    await expect(row202).toBeFocused();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(
      page.getByRole('status').filter({ hasText: 'Sub-issues can only be reordered within their parent' }),
    ).toBeVisible();
    await expect.poll(order).toEqual(['ENG-220', 'ENG-210', 'ENG-200', 'ENG-202', 'ENG-201', 'ENG-203']);

    // The custom order survives a reload and is still grouped
    await page.reload();
    await page.locator('[data-collapse-toggle="ENG-200"]').click();
    await page.locator('[data-collapse-toggle="ENG-201"]').click();
    await expect(rows).toHaveCount(6);
    await expect.poll(order).toEqual(['ENG-220', 'ENG-210', 'ENG-200', 'ENG-202', 'ENG-201', 'ENG-203']);

    expect(errors).toEqual([]);
  });

  test('creates dependencies from both left and right bar connection dots, cancels on Escape, and clears narrow bar labels', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const relationCreates: Array<{ issueId: string; relatedIssueId: string }> = [];

    const dotIssue = (
      n: number,
      start: number,
      due: number,
      state: { name: string; type: string } = { name: 'Todo', type: 'unstarted' },
      completedAt: string | null = null,
    ) =>
      gqlIssue({
        id: `uuid-dot-${n}`,
        identifier: `DOT-${n}`,
        title: `Dot task ${n}`,
        description: `${startTagOffsetDays(start)}\nDetails`,
        dueDate: isoOffsetDays(due),
        priority: 3,
        state,
        completedAt,
      });

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Dot Roadmap' }] } }),
        externalLinks: () => ({
          project: { url: 'https://linear.app/bluecoreenergy/project/dot-roadmap', externalLinks: { nodes: [] } },
        }),
        project: () =>
          gqlProject({
            name: 'Dot Roadmap',
            startDate: isoOffsetDays(-14),
            targetDate: isoOffsetDays(30),
            issues: [dotIssue(1, -6, 0), dotIssue(2, 2, 8), dotIssue(3, 4, 4)],
            doneIssues: [dotIssue(4, -4, -1, { name: 'Done', type: 'completed' }, '2026-01-05T00:00:00Z')],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-dot-1',
                identifier: 'DOT-1',
                relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'DOT-2' } }] },
                children: { nodes: [] },
              },
              {
                id: 'uuid-dot-2',
                identifier: 'DOT-2',
                relations: { nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'DOT-1' } }] },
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
        issueRelationCreate: ({ variables }) => {
          relationCreates.push({
            issueId: typeof variables['issueId'] === 'string' ? variables['issueId'] : '',
            relatedIssueId: typeof variables['relatedIssueId'] === 'string' ? variables['relatedIssueId'] : '',
          });
          return { issueRelationCreate: { success: true } };
        },
        issueUpdate: () => ({ issueUpdate: { success: true } }),
      },
    });

    await page.goto('/app');

    await expect(page.locator('tr[data-task-id]')).toHaveCount(4);

    // Done tasks render no connection dots; active tasks render both left and right dots
    await expect(page.locator('[data-task-id="DOT-4"] [data-connect-dot]')).toHaveCount(0);
    await expect(page.locator('[data-task-id="DOT-1"] [data-connect-dot="blockedBy"]')).toHaveCount(1);
    await expect(page.locator('[data-task-id="DOT-1"] [data-connect-dot="blocks"]')).toHaveCount(1);

    // Connector dots stay hidden at rest even when dependencies exist, and reveal on row hover
    const dot1Blocks = page.locator('[data-task-id="DOT-1"] [data-connect-dot="blocks"]');
    const dot2BlockedBy = page.locator('[data-task-id="DOT-2"] [data-connect-dot="blockedBy"]');
    await expect(dot1Blocks).toHaveClass(/opacity-0/);
    await expect(dot2BlockedBy).toHaveClass(/opacity-0/);
    await expect(dot1Blocks).toHaveCSS('opacity', '0');
    await page.locator('tr[data-task-id="DOT-1"]').hover();
    await expect(dot1Blocks).toHaveCSS('opacity', '1');

    const dragDotToBar = async (dotSelector: string, barSelector: string) => {
      const dotBox = await page.locator(dotSelector).boundingBox();
      const barBox = await page.locator(barSelector).boundingBox();
      if (!dotBox || !barBox) throw new Error('Missing dot/bar box');
      await page.mouse.move(dotBox.x + dotBox.width / 2, dotBox.y + dotBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(barBox.x + barBox.width / 2, barBox.y + barBox.height / 2, { steps: 5 });
      await page.mouse.up();
    };

    // Drag right dot ("blocks") from DOT-1 to DOT-3 -> DOT-1 blocks DOT-3
    await dragDotToBar('[data-task-id="DOT-1"] [data-connect-dot="blocks"]', '[data-task-bar="DOT-3"]');
    await expect.poll(() => relationCreates.length).toBe(1);
    expect(relationCreates[0]).toEqual({ issueId: 'uuid-dot-1', relatedIssueId: 'uuid-dot-3' });

    // Hover narrow bar DOT-3 (still blocks: []) and verify its floating label shifts right to clear the blocks dot
    const dot3Row = page.locator('tr[data-task-id="DOT-3"]');
    const dot3Label = dot3Row.locator('td:last-child > div > span');
    const dot3Circle = page.locator('[data-task-id="DOT-3"] [data-connect-dot="blocks"] span');
    await dot3Row.hover();
    await expect
      .poll(async () => {
        const labelBox = await dot3Label.boundingBox();
        const circleBox = await dot3Circle.boundingBox();
        if (!labelBox || !circleBox) return -1;
        return labelBox.x - (circleBox.x + circleBox.width);
      })
      .toBeGreaterThanOrEqual(0);

    // Drag left dot ("blockedBy") from DOT-2 to DOT-3 -> DOT-3 blocks DOT-2
    await dragDotToBar('[data-task-id="DOT-2"] [data-connect-dot="blockedBy"]', '[data-task-bar="DOT-3"]');
    await expect.poll(() => relationCreates.length).toBe(2);
    expect(relationCreates[1]).toEqual({ issueId: 'uuid-dot-3', relatedIssueId: 'uuid-dot-2' });

    // DOT-3 now has outgoing blocks -> its floating label stays clear of the blocks dot even after hover
    await dot3Row.hover();
    const dot3LabelBox = await dot3Label.boundingBox();
    const dot3CircleBox = await dot3Circle.boundingBox();
    expect(dot3LabelBox).not.toBeNull();
    expect(dot3CircleBox).not.toBeNull();
    if (!dot3LabelBox || !dot3CircleBox) return;
    expect(dot3LabelBox.x).toBeGreaterThanOrEqual(dot3CircleBox.x + dot3CircleBox.width);

    // Dragging from DOT-2's right dot over DOT-1 and pressing Escape cancels cleanly without creating a relation
    const dot2Blocks = page.locator('[data-task-id="DOT-2"] [data-connect-dot="blocks"]');
    await dot2Blocks.scrollIntoViewIfNeeded();
    const dot2BlocksBox = await dot2Blocks.boundingBox();
    const dot1BarBox = await page.locator('[data-task-bar="DOT-1"]').boundingBox();
    expect(dot2BlocksBox).not.toBeNull();
    expect(dot1BarBox).not.toBeNull();
    if (!dot2BlocksBox || !dot1BarBox) return;
    await page.mouse.move(dot2BlocksBox.x + dot2BlocksBox.width / 2, dot2BlocksBox.y + 2);
    await page.mouse.down();
    await page.mouse.move(dot1BarBox.x + dot1BarBox.width / 2, dot1BarBox.y + dot1BarBox.height / 2, { steps: 5 });
    await expect(page.locator('[data-task-bar="DOT-1"]')).toHaveClass(/ring-2/);
    await page.keyboard.press('Escape');
    await page.mouse.up();

    expect(relationCreates).toHaveLength(2);
    await expect(page.locator('[data-task-bar="DOT-1"]')).not.toHaveClass(/ring-2/);

    expect(errors).toEqual([]);
  });

  test('ignores project summary bars when dropping a dependency connection drag', async ({ page }) => {
    const errors = trackErrors(page);
    const relationCreates: Array<{ issueId: string; relatedIssueId: string }> = [];

    await bootApp(page);
    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        externalProjectMilestones: () => ({
          projects: {
            nodes: [
              {
                id: 'proj-2',
                startDate: isoOffsetDays(-5),
                targetDate: isoOffsetDays(20),
                projectMilestones: { nodes: [] },
              },
            ],
          },
        }),
        projects: () => ({
          projects: {
            nodes: [
              { id: 'proj-1', name: 'Commissioning' },
              { id: 'proj-2', name: 'Controls' },
            ],
          },
        }),
        externalLinks: () => ({
          project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
        }),
        project: ({ variables }) => {
          if (variables['id'] === 'proj-2') {
            return gqlProject({
              name: 'Controls',
              startDate: isoOffsetDays(-5),
              targetDate: isoOffsetDays(20),
              issues: [
                gqlIssue({
                  id: 'uuid-ctrl-42',
                  identifier: 'CTRL-42',
                  title: 'Wire PLC cabinet',
                  description: `${startTagOffsetDays(-3)}\nPLC cabinet wiring`,
                  dueDate: isoOffsetDays(6),
                  priority: 1,
                  assignee: { name: 'Carol Vance' },
                  team: { id: 'team-ctrl' },
                }),
              ],
            });
          }

          return gqlProject({
            name: 'Commissioning',
            startDate: isoOffsetDays(-5),
            targetDate: isoOffsetDays(20),
            issues: [
              gqlIssue({
                id: 'uuid-comm-1',
                identifier: 'COMM-1',
                title: 'Run commissioning loop check',
                description: `${startTagOffsetDays(2)}\nLoop check details`,
                dueDate: isoOffsetDays(10),
                state: { name: 'Todo', type: 'unstarted' },
                team: { id: 'team-comm' },
              }),
            ],
          });
        },
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-comm-1',
                identifier: 'COMM-1',
                relations: {
                  nodes: [
                    {
                      type: 'blocked_by',
                      relatedIssue: {
                        id: 'uuid-ctrl-42',
                        identifier: 'CTRL-42',
                        title: 'Wire PLC cabinet',
                        description: `${startTagOffsetDays(-3)}\nPLC cabinet wiring`,
                        dueDate: isoOffsetDays(6),
                        url: 'https://linear.app/bluecoreenergy/issue/CTRL-42',
                        priority: 1,
                        completedAt: null,
                        canceledAt: null,
                        state: { name: 'In Progress', type: 'started' },
                        assignee: { name: 'Carol Vance' },
                        team: { id: 'team-ctrl' },
                        project: { id: 'proj-2', name: 'Controls', targetDate: isoOffsetDays(20) },
                      },
                    },
                  ],
                },
                children: { nodes: [] },
              },
            ],
          },
        }),
        workflowStates: () => ({
          workflowStates: {
            nodes: [
              { id: 'comm-todo', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'comm-done', name: 'Done', type: 'completed', position: 1 },
            ],
          },
        }),
        issueRelationCreate: ({ variables }) => {
          relationCreates.push({
            issueId: typeof variables['issueId'] === 'string' ? variables['issueId'] : '',
            relatedIssueId: typeof variables['relatedIssueId'] === 'string' ? variables['relatedIssueId'] : '',
          });
          return { issueRelationCreate: { success: true } };
        },
      },
    });

    await page.goto('/app');

    const summaryBar = page.locator('[data-project-summary-bar="proj-2"]');
    await expect(summaryBar).toBeVisible();

    const commDot = page.locator('[data-task-id="COMM-1"] [data-connect-dot="blocks"]');
    const dotBox = await commDot.boundingBox();
    const summaryBox = await summaryBar.boundingBox();
    expect(dotBox).not.toBeNull();
    expect(summaryBox).not.toBeNull();
    if (!dotBox || !summaryBox) return;

    await page.mouse.move(dotBox.x + dotBox.width / 2, dotBox.y + dotBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(summaryBox.x + summaryBox.width / 2, summaryBox.y + summaryBox.height / 2, { steps: 5 });
    await expect(summaryBar).not.toHaveClass(/ring-2/);
    await page.mouse.up();

    expect(relationCreates).toEqual([]);
    await expect(summaryBar).not.toHaveClass(/ring-2/);

    expect(errors).toEqual([]);
  });

  test('expands and collapses all milestones and nested subtasks in Project view and disables while filtering (IT-291)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await blockFonts(page);
    await bootApp(page);

    await mockLinearGraphql(page, {
      scheduleMock: defaultScheduleMock,
      handlers: {
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Expand All Roadmap' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Expand All Roadmap',
            startDate: isoOffsetDays(-5),
            targetDate: isoOffsetDays(30),
            milestones: [
              {
                id: 'ms-1',
                name: 'Alpha Gate',
                description: 'First gate',
                targetDate: isoOffsetDays(10),
                sortOrder: 1,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-01T00:00:00Z',
              },
            ],
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'EXP-1',
                title: 'Parent Assembly',
                dueDate: isoOffsetDays(12),
                parent: null,
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'EXP-2',
                title: 'Child Sub-assembly',
                dueDate: isoOffsetDays(8),
                parent: { id: 'uuid-1', identifier: 'EXP-1' },
              }),
              gqlIssue({
                id: 'uuid-3',
                identifier: 'EXP-3',
                title: 'Grandchild Bolt',
                dueDate: isoOffsetDays(6),
                parent: { id: 'uuid-2', identifier: 'EXP-2' },
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'EXP-1',
                relations: { nodes: [] },
                children: { nodes: [{ id: 'uuid-2', completedAt: null, state: { name: 'Todo', type: 'unstarted' } }] },
              },
              {
                id: 'uuid-2',
                identifier: 'EXP-2',
                relations: { nodes: [] },
                children: { nodes: [{ id: 'uuid-3', completedAt: null, state: { name: 'Todo', type: 'unstarted' } }] },
              },
            ],
          },
        }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 }] },
        }),
      },
    });

    await page.goto('/app');

    const expandAllBtn = page.getByTestId('expand-collapse-all');
    await expect(expandAllBtn).toBeVisible();
    await expect(expandAllBtn).toHaveAttribute('aria-label', 'Expand all rows');
    await expect(expandAllBtn).toBeEnabled();
    await expect(page.locator('tr[data-milestone-subrow]')).toHaveCount(0);
    await expect(page.locator('tr[data-task-id]')).toHaveCount(1);

    // Click Expand All -> expands MILESTONES + EXP-1 + EXP-2, revealing milestone sub-row, EXP-2, and EXP-3
    await expandAllBtn.click();
    await expect(expandAllBtn).toHaveAttribute('aria-label', 'Collapse all rows');
    await expect(page.locator('tr[data-milestone-subrow="ms-1"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="EXP-2"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="EXP-3"]')).toBeVisible();

    // Filtering disables the header button while keeping matches expanded
    await page.getByTestId('search-toggle').click();
    const search = page.getByPlaceholder('Search tasks…');
    await search.fill('Grandchild');
    await expect(expandAllBtn).toBeDisabled();
    await search.fill('');
    await expect(expandAllBtn).toBeEnabled();

    // Click Collapse All -> collapses MILESTONES and subtasks back
    await expandAllBtn.click();
    await expect(expandAllBtn).toHaveAttribute('aria-label', 'Expand all rows');
    await expect(page.locator('tr[data-milestone-subrow]')).toHaveCount(0);
    await expect(page.locator('tr[data-task-id]')).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test('persists cascading schedules when creating a dependency and atomically undoes relation + dates on Ctrl+Z', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const relationCreates: Array<{ issueId: string; relatedIssueId: string }> = [];
    const relationDeletes: Array<{ id: string }> = [];
    const dueUpdates: Array<{ id: string; dueDate: string | null }> = [];
    const scheduleUpdates: Array<{ issueId: string; body: string }> = [];

    const today = new Date();
    const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    const firstMondayOffset = (8 - nextMonth.getDay()) % 7;
    const mondayDay = 1 + firstMondayOffset;
    const targetYear = nextMonth.getFullYear();
    const targetMonth = nextMonth.getMonth();
    const fmt = (day: number) => {
      const mm = String(targetMonth + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      return `${targetYear}-${mm}-${dd}`;
    };

    const d1Start = fmt(mondayDay);
    const d1Due = fmt(mondayDay + 4); // Week 1 Fri
    const d2StartOrig = fmt(mondayDay + 2); // Week 1 Wed (overlaps d1)
    const d2DueOrig = fmt(mondayDay + 3); // Week 1 Thu (2d)
    const d2StartNew = fmt(mondayDay + 7); // Week 2 Mon
    const d2DueNew = fmt(mondayDay + 8); // Week 2 Tue
    const d3StartOrig = fmt(mondayDay + 4); // Week 1 Fri (1d)
    const d3DueOrig = fmt(mondayDay + 4);
    const d3StartNew = fmt(mondayDay + 9); // Week 2 Wed
    const d3DueNew = fmt(mondayDay + 9);

    const activeRelations: Array<{ id: string; issueId: string; relatedIssueId: string }> = [
      { id: 'rel-2-3', issueId: 'uuid-dot-2', relatedIssueId: 'uuid-dot-3' },
    ];
    const issueState: Record<
      string,
      { dueDate: string | null; comments: Array<{ id: string; body: string; createdAt: string; updatedAt: string }> }
    > = {
      'uuid-dot-1': {
        dueDate: d1Due,
        comments: [
          {
            id: 'c-1',
            body: `**GanttSmart Schedule**\nstart: ${d1Start}\nend: ${d1Due}`,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
      },
      'uuid-dot-2': {
        dueDate: d2DueOrig,
        comments: [
          {
            id: 'c-2',
            body: `**GanttSmart Schedule**\nstart: ${d2StartOrig}\nend: ${d2DueOrig}`,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
      },
      'uuid-dot-3': {
        dueDate: d3DueOrig,
        comments: [
          {
            id: 'c-3',
            body: `**GanttSmart Schedule**\nstart: ${d3StartOrig}\nend: ${d3DueOrig}`,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
      },
    };

    await bootApp(page);
    await mockLinearGraphql(page, {
      handlers: {
        initiativesDirectory: () => ({
          initiatives: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
        }),
        projectStatuses: () => ({ projectStatuses: { nodes: [] } }),
        externalProjectMilestones: () => ({ projects: { nodes: [] } }),
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Dot Cascade' }] } }),
        externalLinks: () => ({
          project: { url: 'https://linear.app/bluecoreenergy/project/dot-cascade', externalLinks: { nodes: [] } },
        }),
        project: () =>
          gqlProject({
            name: 'Dot Cascade',
            startDate: d1Start,
            targetDate: fmt(mondayDay + 20),
            issues: [
              gqlIssue({
                id: 'uuid-dot-1',
                identifier: 'DOT-1',
                title: 'Dot task 1',
                description: `start: ${d1Start}`,
                dueDate: d1Due,
                state: { name: 'Todo', type: 'unstarted' },
              }),
              gqlIssue({
                id: 'uuid-dot-2',
                identifier: 'DOT-2',
                title: 'Dot task 2',
                description: `start: ${d2StartOrig}`,
                dueDate: d2DueOrig,
                state: { name: 'Todo', type: 'unstarted' },
              }),
              gqlIssue({
                id: 'uuid-dot-3',
                identifier: 'DOT-3',
                title: 'Dot task 3',
                description: `start: ${d3StartOrig}`,
                dueDate: d3DueOrig,
                state: { name: 'Todo', type: 'unstarted' },
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              { id: 'uuid-dot-1', identifier: 'DOT-1', relations: { nodes: [] }, children: { nodes: [] } },
              {
                id: 'uuid-dot-2',
                identifier: 'DOT-2',
                relations: { nodes: [{ type: 'blocks', relatedIssue: { identifier: 'DOT-3' } }] },
                children: { nodes: [] },
              },
              {
                id: 'uuid-dot-3',
                identifier: 'DOT-3',
                relations: { nodes: [{ type: 'blocked_by', relatedIssue: { identifier: 'DOT-2' } }] },
                children: { nodes: [] },
              },
            ],
          },
        }),
        scheduleComments: () => ({
          issues: {
            nodes: Object.entries(issueState).map(([id, s]) => ({ id, comments: { nodes: s.comments } })),
          },
        }),
        issueRelations: ({ variables }) => {
          const id = typeof variables['id'] === 'string' ? variables['id'] : '';
          return {
            issue: {
              relations: {
                nodes: activeRelations
                  .filter((r) => r.issueId === id)
                  .map((r) => ({ id: r.id, type: 'blocks', relatedIssue: { id: r.relatedIssueId } })),
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          };
        },
        issueSchedule: ({ variables }) => {
          const id = typeof variables['id'] === 'string' ? variables['id'] : '';
          const s = issueState[id];
          return {
            issue: {
              description: '',
              dueDate: s?.dueDate ?? null,
              updatedAt: '2026-01-01T00:00:00Z',
              comments: { nodes: s?.comments ?? [] },
            },
          };
        },
        issueUpdate: ({ variables }) => {
          const id = typeof variables['id'] === 'string' ? variables['id'] : '';
          const dueDate = typeof variables['dueDate'] === 'string' ? variables['dueDate'] : null;
          dueUpdates.push({ id, dueDate });
          const s = issueState[id];
          if (s && dueDate !== null) s.dueDate = dueDate;
          return { issueUpdate: { success: true } };
        },
        commentUpdate: ({ variables }) => {
          const commentId = typeof variables['commentId'] === 'string' ? variables['commentId'] : '';
          const body = typeof variables['body'] === 'string' ? variables['body'] : '';
          for (const [issueId, s] of Object.entries(issueState)) {
            const c = s.comments.find((item) => item.id === commentId);
            if (c) {
              c.body = body;
              c.updatedAt = new Date().toISOString();
              scheduleUpdates.push({ issueId, body });
            }
          }
          return { commentUpdate: { success: true } };
        },
        issueRelationCreate: ({ variables }) => {
          const issueId = typeof variables['issueId'] === 'string' ? variables['issueId'] : '';
          const relatedIssueId = typeof variables['relatedIssueId'] === 'string' ? variables['relatedIssueId'] : '';
          relationCreates.push({ issueId, relatedIssueId });
          activeRelations.push({ id: `rel-created-${relationCreates.length}`, issueId, relatedIssueId });
          return { issueRelationCreate: { success: true } };
        },
        issueRelationDelete: ({ variables }) => {
          const id = typeof variables['id'] === 'string' ? variables['id'] : '';
          relationDeletes.push({ id });
          const idx = activeRelations.findIndex((r) => r.id === id);
          if (idx >= 0) activeRelations.splice(idx, 1);
          return { issueRelationDelete: { success: true } };
        },
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 }] },
        }),
        viewer: () => ({ viewer: { id: 'usr-1', name: 'Demo User' } }),
      },
    });

    await page.goto('/app');
    await expect(page.locator('tr[data-task-id="DOT-1"]')).toBeVisible();

    const dot1Blocks = page.locator('[data-task-id="DOT-1"] [data-connect-dot="blocks"]');
    const dot2Bar = page.locator('[data-task-bar="DOT-2"]');
    await dot1Blocks.scrollIntoViewIfNeeded();
    const dotBox = await dot1Blocks.boundingBox();
    const barBox = await dot2Bar.boundingBox();
    if (!dotBox || !barBox) throw new Error('Missing dot/bar box');
    await page.mouse.move(dotBox.x + dotBox.width / 2, dotBox.y + dotBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(barBox.x + barBox.width / 2, barBox.y + barBox.height / 2, { steps: 5 });
    await page.mouse.up();

    await expect.poll(() => relationCreates.length).toBe(1);
    expect(relationCreates[0]).toEqual({ issueId: 'uuid-dot-1', relatedIssueId: 'uuid-dot-2' });
    await expect.poll(() => dueUpdates.length).toBe(2);
    expect(dueUpdates).toEqual(
      expect.arrayContaining([
        { id: 'uuid-dot-2', dueDate: d2DueNew },
        { id: 'uuid-dot-3', dueDate: d3DueNew },
      ]),
    );
    expect(scheduleUpdates).toEqual(
      expect.arrayContaining([
        { issueId: 'uuid-dot-2', body: `**GanttSmart Schedule**\nstart: ${d2StartNew}\nend: ${d2DueNew}` },
        { issueId: 'uuid-dot-3', body: `**GanttSmart Schedule**\nstart: ${d3StartNew}\nend: ${d3DueNew}` },
      ]),
    );

    // Single Ctrl+Z deletes relation AND restores both cascaded tasks in Linear
    dueUpdates.length = 0;
    scheduleUpdates.length = 0;
    await page.keyboard.press('ControlOrMeta+z');

    await expect(page.getByText('Undone: DOT-1 blocks DOT-2')).toBeVisible();
    await expect.poll(() => relationDeletes.length).toBe(1);
    await expect.poll(() => dueUpdates.length).toBe(2);
    expect(dueUpdates).toEqual(
      expect.arrayContaining([
        { id: 'uuid-dot-2', dueDate: d2DueOrig },
        { id: 'uuid-dot-3', dueDate: d3DueOrig },
      ]),
    );
    expect(scheduleUpdates).toEqual(
      expect.arrayContaining([
        { issueId: 'uuid-dot-2', body: `**GanttSmart Schedule**\nstart: ${d2StartOrig}\nend: ${d2DueOrig}` },
        { issueId: 'uuid-dot-3', body: `**GanttSmart Schedule**\nstart: ${d3StartOrig}\nend: ${d3DueOrig}` },
      ]),
    );

    expect(errors).toEqual([]);
  });

  test('renders a 6px gap between consecutive back-to-back bars at day scale and avoids backwards arrow loops across day/week/month zoom (IT-300)', async ({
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
            targetDate: isoOffsetDays(30),
            issues: [
              gqlIssue({
                id: 'uuid-seq-1',
                identifier: 'SEQ-1',
                title: 'Phase 1 design',
                description: `${startTagOffsetDays(0)}\nPhase 1`,
                dueDate: isoOffsetDays(3), // ends Day +3
              }),
              gqlIssue({
                id: 'uuid-seq-2',
                identifier: 'SEQ-2',
                title: 'Phase 2 build',
                description: `${startTagOffsetDays(4)}\nPhase 2`,
                dueDate: isoOffsetDays(7), // starts Day +4 (consecutive back-to-back!)
              }),
              gqlIssue({
                id: 'uuid-seq-3',
                identifier: 'SEQ-3',
                title: 'Violated overlap',
                description: `${startTagOffsetDays(2)}\nOverlap`,
                dueDate: isoOffsetDays(6), // starts Day +2 <= SEQ-1 due Day +3 (violated!)
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-seq-1',
                identifier: 'SEQ-1',
                relations: {
                  nodes: [
                    { type: 'blocks', relatedIssue: { identifier: 'SEQ-2' } },
                    { type: 'blocks', relatedIssue: { identifier: 'SEQ-3' } },
                  ],
                },
                children: { nodes: [] },
              },
            ],
          },
        }),
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 }] },
        }),
      },
    });

    await page.goto('/app');
    const bar1 = page.locator('[data-task-bar="SEQ-1"]');
    const bar2 = page.locator('[data-task-bar="SEQ-2"]');
    const bar3 = page.locator('[data-task-bar="SEQ-3"]');
    await expect(bar1).toBeVisible();
    await expect(bar2).toBeVisible();

    const [b1, b2, chartBox] = await Promise.all([
      bar1.boundingBox(),
      bar2.boundingBox(),
      page.getByTestId('gantt-chart-body').boundingBox(),
    ]);
    expect(b1).not.toBeNull();
    expect(b2).not.toBeNull();
    expect(chartBox).not.toBeNull();
    if (!b1 || !b2 || !chartBox) return;

    // 6px visual gap between consecutive back-to-back bars at day scale
    expect(b2.x - (b1.x + b1.width)).toBeCloseTo(6, 0);

    // Non-violated consecutive arrow SEQ-1 -> SEQ-2 must never loop left behind SEQ-2's left edge
    const assertNonBackwards = async () => {
      const [box1, box2, cBox] = await Promise.all([
        bar1.boundingBox(),
        bar2.boundingBox(),
        page.getByTestId('gantt-chart-body').boundingBox(),
      ]);
      if (!box1 || !box2 || !cBox) return;
      const d =
        (await page.locator('svg path[data-arrow-source="SEQ-1"][data-arrow-target="SEQ-2"]').getAttribute('d')) ?? '';
      const xs: number[] = [];
      for (const cmd of d.trim().split(/\s+(?=[MHVLQ])/)) {
        const op = cmd[0];
        const nums =
          cmd
            .slice(1)
            .match(/-?[\d.]+/g)
            ?.map(Number) ?? [];
        if (op === 'M' || op === 'L' || op === 'H') {
          if (nums[0] !== undefined) xs.push(nums[0]);
        } else if (op === 'Q') {
          if (nums[0] !== undefined) xs.push(nums[0]);
          if (nums[2] !== undefined) xs.push(nums[2]);
        }
      }
      expect(xs.length).toBeGreaterThan(0);
      const seq1RightSvg = box1.x + box1.width - cBox.x;
      const seq2LeftSvg = box2.x - cBox.x;
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(Math.min(seq1RightSvg, seq2LeftSvg) - 1);
    };

    await assertNonBackwards();

    // Zoom out to week scale -> consecutive arrow stays forward/clear of SEQ-2 left edge
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('-');
    }
    await expect(page.locator('[data-today-line]').first()).toBeVisible();
    await assertNonBackwards();

    // Zoom out further to month scale -> stays clear of SEQ-2 left edge
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('-');
    }
    await expect(bar2).toBeVisible();
    await assertNonBackwards();

    // Genuinely violated dependency SEQ-1 -> SEQ-3 keeps orange dashed conflict treatment
    await expect(bar3).toBeVisible();
    const violatedArrow = page.locator('svg path[data-arrow-source="SEQ-1"][data-arrow-target="SEQ-3"]');
    await expect(violatedArrow).toHaveAttribute('stroke', '#f97316');
    await expect(violatedArrow).toHaveAttribute('stroke-dasharray', '8 4');

    expect(errors).toEqual([]);
  });

  test('moves upstream bar and cascades across a downstream issue whose schedule comment belongs to another user (IT-302)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await bootApp(page);

    const today = new Date();
    const daysUntilMonday = (1 - today.getDay() + 7) % 7;
    const s1Orig = isoOffsetDays(daysUntilMonday); // Monday
    const d1Orig = isoOffsetDays(daysUntilMonday + 2); // Wednesday (3 workdays)
    const s2Orig = isoOffsetDays(daysUntilMonday + 3); // Thursday
    const d2Orig = isoOffsetDays(daysUntilMonday + 4); // Friday (2 workdays)

    const viewer = { id: 'usr-nate', name: 'Nate Jones' };
    const issueState: Record<
      string,
      {
        dueDate: string;
        comments: Array<{
          id: string;
          body: string;
          createdAt: string;
          updatedAt: string;
          editedAt: string | null;
          parentId: string | null;
          user: { id: string } | null;
          children: { nodes: Array<{ id: string }> };
        }>;
      }
    > = {
      'uuid-1': {
        dueDate: d1Orig,
        comments: [
          {
            id: 'c-root-1',
            body: `**GanttSmart Schedule**\nstart: ${s1Orig}\nend: ${d1Orig}`,
            createdAt: '2026-12-01T00:00:00Z',
            updatedAt: '2026-12-01T00:00:00Z',
            editedAt: null,
            parentId: null,
            user: { id: 'usr-nate' },
            children: { nodes: [] },
          },
        ],
      },
      'uuid-2': {
        dueDate: d2Orig,
        comments: [
          {
            id: 'c-root-2-andrew',
            body: `**GanttSmart Schedule**\nstart: ${s2Orig}\nend: ${d2Orig}`,
            createdAt: '2026-12-02T00:00:00Z',
            updatedAt: '2026-12-02T00:00:00Z',
            editedAt: null,
            parentId: null,
            user: { id: 'usr-andrew' },
            children: { nodes: [] },
          },
        ],
      },
    };

    const commentCreates: Array<{ issueId: string; parentId: string | null; body: string }> = [];
    const commentUpdates: Array<{ commentId: string; body: string }> = [];

    await mockLinearGraphql(page, {
      handlers: {
        initiativesDirectory: () => ({
          initiatives: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
        }),
        projectStatuses: () => ({
          projectStatuses: {
            nodes: [{ id: 'ps-started', name: 'In Progress', type: 'started', position: 0 }],
          },
        }),
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'ZPPT - Electrical' }] } }),
        externalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'ZPPT - Electrical',
            startDate: isoOffsetDays(-5),
            targetDate: isoOffsetDays(30),
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-30',
                title: 'Create power budget',
                dueDate: d1Orig,
                assignee: { name: 'Nate Jones' },
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-32',
                title: 'Create system schematic',
                dueDate: d2Orig,
                assignee: { name: 'Nate Jones' },
              }),
            ],
          }),
        relations: () => ({
          issues: {
            nodes: [
              {
                id: 'uuid-1',
                identifier: 'ENG-30',
                relations: {
                  nodes: [
                    {
                      type: 'blocks',
                      relatedIssue: {
                        id: 'uuid-2',
                        identifier: 'ENG-32',
                        title: 'Create system schematic',
                        project: { id: 'proj-1', name: 'ZPPT - Electrical' },
                      },
                    },
                  ],
                },
                children: { nodes: [] },
              },
              {
                id: 'uuid-2',
                identifier: 'ENG-32',
                relations: {
                  nodes: [
                    {
                      type: 'blocked_by',
                      relatedIssue: {
                        id: 'uuid-1',
                        identifier: 'ENG-30',
                        title: 'Create power budget',
                        project: { id: 'proj-1', name: 'ZPPT - Electrical' },
                      },
                    },
                  ],
                },
                children: { nodes: [] },
              },
            ],
          },
        }),
        scheduleComments: () => ({
          issues: {
            nodes: Object.entries(issueState).map(([id, s]) => ({
              id,
              updatedAt: '2026-12-02T00:00:00Z',
              comments: { nodes: s.comments },
            })),
          },
        }),
        issueSchedule: ({ variables }) => {
          const id = typeof variables['id'] === 'string' ? variables['id'] : '';
          const s = issueState[id];
          return {
            viewer,
            issue: {
              description: '',
              dueDate: s?.dueDate ?? null,
              updatedAt: '2026-12-02T00:00:00Z',
              comments: { nodes: s?.comments ?? [] },
            },
          };
        },
        issueUpdate: ({ variables }) => {
          const id = typeof variables['id'] === 'string' ? variables['id'] : '';
          const dueDate = typeof variables['dueDate'] === 'string' ? variables['dueDate'] : null;
          const s = issueState[id];
          if (s && dueDate !== null) s.dueDate = dueDate;
          return { issueUpdate: { success: true } };
        },
        commentCreate: ({ variables }) => {
          const issueId = typeof variables['issueId'] === 'string' ? variables['issueId'] : '';
          const body = typeof variables['body'] === 'string' ? variables['body'] : '';
          const parentId = typeof variables['parentId'] === 'string' ? variables['parentId'] : null;
          commentCreates.push({ issueId, parentId, body });
          const s = issueState[issueId];
          if (s) {
            const now = new Date().toISOString();
            s.comments.push({
              id: `c-reply-${issueId}-${s.comments.length + 1}`,
              body,
              createdAt: now,
              updatedAt: now,
              editedAt: null,
              parentId,
              user: { id: viewer.id },
              children: { nodes: [] },
            });
          }
          return { commentCreate: { success: true } };
        },
        commentUpdate: ({ variables, route }) => {
          const commentId = typeof variables['commentId'] === 'string' ? variables['commentId'] : '';
          const body = typeof variables['body'] === 'string' ? variables['body'] : '';
          for (const s of Object.values(issueState)) {
            const hit = s.comments.find((c) => c.id === commentId);
            if (hit) {
              if (hit.user?.id !== viewer.id) {
                return route.fulfill({
                  status: 200,
                  contentType: 'application/json',
                  body: JSON.stringify({
                    errors: [{ message: 'Cannot modify Comment', extensions: { code: 'FORBIDDEN', statusCode: 403 } }],
                  }),
                });
              }
              const now = new Date().toISOString();
              hit.body = body;
              hit.updatedAt = now;
              hit.editedAt = now;
              commentUpdates.push({ commentId, body });
              return { commentUpdate: { success: true } };
            }
          }
          return { commentUpdate: { success: true } };
        },
        workflowStates: () => ({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        }),
        viewer: () => ({ viewer }),
      },
    });

    await page.goto('/app');
    const row1 = page.locator('tr[data-task-id="ENG-30"]');
    const bar1 = page.locator('[data-task-bar="ENG-30"]');
    const bar2 = page.locator('[data-task-bar="ENG-32"]');
    await expect(bar1).toBeVisible();
    await expect(bar2).toBeVisible();

    // 1. Drag ENG-30 forward by 2 days (+56px at 28px/day), cascading ENG-32 (whose schedule comment belongs to Andrew)
    const box1 = await bar1.boundingBox();
    if (!box1) throw new Error('Missing ENG-30 bar box');
    const startX = box1.x + box1.width / 2;
    const startY = box1.y + box1.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 56, startY, { steps: 4 });
    await page.mouse.up();

    await expect(page.getByText('Updated ENG-30 (+1 cascaded)')).toBeVisible();
    await expect.poll(() => commentCreates.length).toBe(1);
    expect(commentCreates[0]).toMatchObject({
      issueId: 'uuid-2',
      parentId: 'c-root-2-andrew',
    });
    expect(commentUpdates.some((u) => u.commentId === 'c-root-1')).toBe(true);
    expect(commentUpdates.some((u) => u.commentId === 'c-root-2-andrew')).toBe(false);

    // 2. Nudging ENG-30 again via Shift+ArrowRight updates Nate's newly created reply on ENG-32 in place (no second reply)
    commentUpdates.length = 0;
    await row1.focus();
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(() => commentUpdates.length).toBe(2);
    expect(commentCreates).toHaveLength(1);
    expect(commentUpdates.map((u) => u.commentId)).toEqual(expect.arrayContaining(['c-root-1', 'c-reply-uuid-2-2']));
    await expect(page.getByText(/Cannot modify Comment/i)).toHaveCount(0);

    expect(errors).toEqual([]);
  });
});
