import { expect, test, type Route } from '@playwright/test';
import { mockInitiativeWorkspace, trackErrors } from './helpers/index.js';

test.describe('Initiatives, Sub-initiatives, Projects & Breadcrumb Navigation', () => {
  test('deep links via ?initiative=, enforces selected-level-1 collapse, and lazy-loads 50+ project initiatives', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const { projectIssueFetches } = await mockInitiativeWorkspace(page, { extraProjectCount: 50 });

    await page.goto('/app?initiative=I-7');

    // Breadcrumb shows BC15 Gen 1 / All (without Workspace segment)
    const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
    await expect(nav).toContainText('BC15 Gen 1');
    await expect(nav).toContainText('All');
    await expect(nav).not.toContainText('Workspace');

    // Direct children of BC15 Gen 1 (Operations Software sub-initiative + Shared Core + 50 workstreams) are visible
    // and collapsed by default — zero upfront project issue queries!
    await expect(page.locator('tr[data-row-key="init:init-ops"]')).toBeVisible();
    await expect(page.locator('tr[data-row-key="proj:proj-core"]')).toBeVisible();
    await expect(page.locator('tr[data-row-key="proj:proj-extra-50"]')).toBeVisible();
    await expect.poll(() => projectIssueFetches).toEqual([]);

    // Project ID cell stays blank (IT-276: ticket IDs only in ID column)
    const coreIdCell = page.locator('tr[data-row-key="proj:proj-core"] td[data-column-key="id"]');
    await expect(coreIdCell).toHaveText('');
    // Initiative ID cell is blank and health dot renders in Status column instead (IT-276)
    await expect(page.locator('tr[data-row-key="init:init-ops"] td[data-column-key="id"]')).toHaveText('');
    await expect(
      page.locator('tr[data-row-key="init:init-ops"] td[data-column-key="status"] [data-health-dot]'),
    ).toHaveCount(1);

    // Sub-initiative Operations Software starts collapsed; expanding reveals Ops MVP
    const initToggle = page.locator('[data-collapse-toggle="init:init-ops"]');
    await expect(initToggle).toHaveAttribute('aria-expanded', 'false');
    await initToggle.click();
    await expect(initToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"]')).toBeVisible();
    await expect(
      page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"] td[data-column-key="id"]'),
    ).toHaveText('');
    // Still zero issue queries until a Project row is expanded!
    await expect.poll(() => projectIssueFetches).toEqual([]);

    // Expanding Ops MVP lazy-loads its issues, with sub-issue OPS-2 collapsed under OPS-1
    const projToggle = page.locator('[data-collapse-toggle="init:init-ops/proj:proj-ops-mvp"]');
    await projToggle.click();
    await expect.poll(() => projectIssueFetches).toEqual(['proj-ops-mvp']);
    await expect(page.locator('tr[data-task-id="OPS-1"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="OPS-2"]')).toHaveCount(0);

    // Expanding OPS-1 reveals OPS-2
    const issueToggle = page.locator('[data-collapse-toggle="init:init-ops/proj:proj-ops-mvp/OPS-1"]');
    await issueToggle.click();
    await expect(page.locator('tr[data-task-id="OPS-2"]')).toBeVisible();

    // Opening Shared Core DetailPanel displays its uppercased slugId instead of generic PROJECT
    const coreBar = page.locator('[data-task-bar="proj:proj-core"]');
    const coreBarBox = await coreBar.boundingBox();
    expect(coreBarBox).not.toBeNull();
    if (!coreBarBox) return;
    const visibleBarX = Math.max(coreBarBox.x + 12, 820);
    await page.mouse.click(
      Math.min(visibleBarX, coreBarBox.x + coreBarBox.width - 12, 1240),
      coreBarBox.y + coreBarBox.height / 2,
    );
    await expect(page.getByRole('button', { name: 'Open Project' })).toBeVisible();
    await expect(page.getByText('9F8E7D6C5B4A')).toHaveCount(1);
    await expect(page.getByText('PROJECT', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    expect(errors).toEqual([]);
  });

  test('navigates cascading breadcrumb, selects None, jumps back to root Initiative, and supports Add to Linear on an initiative', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const { externalLinkCreates } = await mockInitiativeWorkspace(page);

    await page.goto('/app?initiative=init-ops');

    // Breadcrumb shows BC15 Gen 1 / Operations Software / All
    const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
    await expect(nav).toContainText('BC15 Gen 1');
    await expect(nav).toContainText('Operations Software');
    await expect(page.getByTestId('folder-breadcrumb-trigger')).toHaveText('All');

    // Click ancestor BC15 Gen 1 -> jumps up to BC15 Gen 1
    await nav.getByRole('button', { name: 'BC15 Gen 1' }).click();
    await expect(page).toHaveURL(/initiative=init-root/);
    await expect(page.locator('tr[data-row-key="init:init-ops"]')).toBeVisible();

    // Click active parent BC15 Gen 1 -> jumps back to root Initiative selector (?scope=workspace)
    await nav.getByRole('button', { name: 'BC15 Gen 1' }).click();
    await expect(page).toHaveURL(/scope=workspace/);
    await expect(page.getByTestId('folder-breadcrumb-trigger')).toHaveText('Initiative');
    await expect(page.locator('tr[data-row-key="init:init-root"]')).toBeVisible();
    await expect(page.locator('tr[data-row-key="init:init-ops"]')).toHaveCount(0);

    // Open root Initiative dropdown: lists None + initiatives & sub-initiatives (no projects)
    await page.getByTestId('folder-breadcrumb-trigger').click();
    await expect(page.getByRole('option', { name: 'None' })).toBeVisible();
    await expect(page.getByRole('option', { name: /Shared Core/ })).toHaveCount(0);
    await expect(page.getByRole('option', { name: /Ops MVP/ })).toHaveCount(0);

    // Select None -> switches to ?scope=none without initiatives
    await page.getByRole('option', { name: 'None' }).click();
    await expect(page).toHaveURL(/scope=none/);
    await expect(page.getByTestId('folder-breadcrumb-trigger')).toHaveText('None');
    await expect(page.locator('tr[data-row-key="init:init-root"]')).toHaveCount(0);

    // Reopen root Initiative dropdown and search for BC15 Gen 1
    await page.getByTestId('folder-breadcrumb-trigger').click();
    const search = page.getByPlaceholder('Search initiatives…');
    await search.fill('BC15');
    await page.getByRole('option', { name: /BC15 Gen 1/ }).click();
    await expect(page).toHaveURL(/initiative=init-root/);
    await expect(nav).toContainText('BC15 Gen 1');
    await expect(page.getByTestId('folder-breadcrumb-trigger')).toHaveText('All');

    // Account menu -> Add to Linear on Initiative
    await page.getByRole('button', { name: 'Account' }).click();
    await page.getByRole('button', { name: 'Add to Linear' }).click();
    await expect.poll(() => externalLinkCreates.length).toBe(1);
    expect(externalLinkCreates[0]).toMatchObject({
      initiativeId: 'init-root',
      label: 'Open in GanttSmart',
    });

    expect(errors).toEqual([]);
  });

  test('edits and drags Initiative and Project rows with Ctrl+Z Undo restoring prior date resolutions', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const { projectUpdates, initiativeUpdates } = await mockInitiativeWorkspace(page);

    await page.goto('/app?scope=workspace');

    // Clicking an Initiative or Project name opens DetailPanel (IT-283)
    const initRow = page.locator('tr[data-row-key="init:init-root"]');
    await initRow.locator('[data-task-title="init:init-root"]').click();
    await expect(page.locator('#detail-panel-title')).toHaveText('BC15 Gen 1');
    await page.keyboard.press('Escape');
    await expect(page.locator('#detail-panel-title')).toHaveCount(0);

    // Rename BC15 Gen 1 inline via pencil button
    await initRow.locator('[data-rename-title="init:init-root"]').click();
    const titleInput = initRow.locator('input[data-inline-edit="title"]');
    await titleInput.fill('BC15 Gen 1 Updated');
    await titleInput.press('Enter');

    await expect(page.getByText('Renamed BC15 Gen 1')).toBeVisible();
    await expect.poll(() => initiativeUpdates.some((u) => u.input['name'] === 'BC15 Gen 1 Updated')).toBe(true);

    // Undo rename with Ctrl+Z (wait for toast Undo button so undo stack is guaranteed committed)
    await page.keyboard.press('Control+z');
    await expect.poll(() => initiativeUpdates.some((u) => u.input['name'] === 'BC15 Gen 1')).toBe(true);

    // Drag Initiative bar horizontally -> clears targetDateResolution, then Ctrl+Z restores 'year'
    const frozenColsRight = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('#gantt-export-target thead th[data-frozen="true"]')).reduce(
        (sum, th) => sum + th.getBoundingClientRect().width,
        0,
      ),
    );
    const initBar = page.locator('[data-task-bar="init:init-root"]');
    const initBox = await initBar.boundingBox();
    expect(initBox).not.toBeNull();
    if (!initBox) return;
    const initDragStartX = Math.min(
      Math.max(initBox.x + Math.min(80, initBox.width / 2), frozenColsRight + 40),
      initBox.x + initBox.width - 20,
    );
    await page.mouse.move(initDragStartX, initBox.y + initBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(initDragStartX + 40, initBox.y + initBox.height / 2, { steps: 5 });
    await page.mouse.up();

    await expect(page.getByText('Initiative schedule updated')).toBeVisible();
    await expect
      .poll(() => initiativeUpdates.some((u) => u.id === 'init-root' && u.input['targetDateResolution'] === null))
      .toBe(true);

    await page.keyboard.press('Control+z');
    await expect
      .poll(() => initiativeUpdates.some((u) => u.id === 'init-root' && u.input['targetDateResolution'] === 'year'))
      .toBe(true);

    // Drill into BC15 Gen 1 via folder breadcrumb and edit Shared Core status + drag bar
    await page.getByTestId('folder-breadcrumb-trigger').click();
    await page.getByRole('option', { name: /^BC15 Gen 1\b/ }).click();
    const projRow = page.locator('tr[data-row-key="proj:proj-core"]');
    await projRow.locator('[data-task-title="proj:proj-core"]').click();
    await expect(page.locator('#detail-panel-title')).toHaveText('Shared Core');
    await page.keyboard.press('Escape');
    await expect(page.locator('#detail-panel-title')).toHaveCount(0);

    await projRow.locator('[data-status-cell="proj:proj-core"]').click();
    await page.getByRole('option', { name: 'In Progress' }).click();
    await expect(page.getByText('Status → In Progress')).toBeVisible();
    await expect.poll(() => projectUpdates.some((u) => u.input['statusId'] === 'ps-started')).toBe(true);

    // Drag Shared Core bar horizontally -> clears targetDateResolution to null
    const projBar = page.locator('[data-task-bar="proj:proj-core"]');
    const box = await projBar.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    const dragStartX = Math.min(
      Math.max(box.x + Math.min(80, box.width / 2), frozenColsRight + 40),
      box.x + box.width - 20,
    );
    await page.mouse.move(dragStartX, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(dragStartX + 40, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();

    await expect(page.getByText('Project schedule updated')).toBeVisible();
    await expect
      .poll(() => projectUpdates.some((u) => u.id === 'proj-core' && u.input['targetDateResolution'] === null))
      .toBe(true);

    // Undo bar drag -> restores prior 'quarter' resolution
    await page.keyboard.press('Control+z');
    await expect
      .poll(() => projectUpdates.some((u) => u.id === 'proj-core' && u.input['targetDateResolution'] === 'quarter'))
      .toBe(true);

    expect(errors).toEqual([]);
  });

  test('rolls up cross-project dependency arrows onto collapsed Sub-initiative and Project bars', async ({ page }) => {
    const errors = trackErrors(page);
    await mockInitiativeWorkspace(page);

    await page.goto('/app?initiative=init-root');

    // Expand Operations Software -> expand Ops MVP (loads OPS-1 -> CORE-1) and expand Shared Core (loads CORE-1)
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    await page.locator('[data-collapse-toggle="init:init-ops/proj:proj-ops-mvp"]').click();
    await page.locator('[data-collapse-toggle="proj:proj-core"]').click();

    const arrow = (from: string, to: string) =>
      page.locator(`svg path[data-arrow-source="${from}"][data-arrow-target="${to}"]`);

    await expect(arrow('OPS-1', 'CORE-1')).toHaveCount(1);
    await expect(arrow('OPS-1', 'CORE-1')).toHaveAttribute('data-cross-project', 'true');

    // Collapse Shared Core -> arrow rolls up onto proj:proj-core
    await page.locator('[data-collapse-toggle="proj:proj-core"]').click();
    await expect(arrow('OPS-1', 'proj:proj-core')).toHaveCount(1);

    // Collapse Operations Software -> arrow rolls up onto init:init-ops -> proj:proj-core
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    await expect(arrow('init:init-ops', 'proj:proj-core')).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test('Option A filter chevron locking: locks auto-expanded containers while keeping unloaded projects expandable to lazy-load', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const { projectIssueFetches } = await mockInitiativeWorkspace(page);

    await page.goto('/app?initiative=init-root');

    // Load Ops MVP once, then collapse Operations Software back down; leave Shared Core unloaded
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    await page.locator('[data-collapse-toggle="init:init-ops/proj:proj-ops-mvp"]').click();
    await expect(page.locator('tr[data-task-id="OPS-1"]')).toBeVisible();
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    await expect(page.locator('tr[data-task-id="OPS-1"]')).toHaveCount(0);
    expect(projectIssueFetches).toEqual(['proj-ops-mvp']);

    // 1) Search "OPS" (matches OPS-1 & OPS-2): all 3 auto-expanded levels lock with container-aware tooltips
    await page.locator('th[data-column-key="task"]').getByTestId('search-toggle').click();
    const searchInput = page.locator('th[data-column-key="task"]').getByRole('searchbox', { name: 'Search items…' });
    await searchInput.fill('OPS');

    const initToggle = page.locator('[data-collapse-toggle="init:init-ops"]');
    const opsMvpToggle = page.locator('[data-collapse-toggle="init:init-ops/proj:proj-ops-mvp"]');
    const ops1Toggle = page.locator('[data-collapse-toggle="init:init-ops/proj:proj-ops-mvp/OPS-1"]');
    await expect(page.locator('tr[data-task-id="OPS-1"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="OPS-2"]')).toBeVisible();
    await expect(initToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(initToggle).toBeDisabled();
    await expect(initToggle).toHaveAttribute('title', 'Matching items stay expanded while filtering');
    await expect(opsMvpToggle).toBeDisabled();
    await expect(opsMvpToggle).toHaveAttribute('title', 'Matching items stay expanded while filtering');
    await expect(ops1Toggle).toBeDisabled();
    await expect(ops1Toggle).toHaveAttribute('title', 'Sub-issues stay expanded while filtering');

    // 2) Filter by "Nate" (matches Shared Core lead while still unloaded, plus CORE-1 once loaded):
    // Unloaded Shared Core stays collapsed & unlocked so clicking it lazy-loads CORE-1
    await searchInput.fill('Nate');
    const coreToggle = page.locator('[data-collapse-toggle="proj:proj-core"]');
    await expect(coreToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(coreToggle).toBeEnabled();
    await coreToggle.click();

    await expect.poll(() => projectIssueFetches).toEqual(['proj-ops-mvp', 'proj-core']);
    await expect(page.locator('tr[data-task-id="CORE-1"]')).toBeVisible();
    // Now Shared Core has a matching scheduled child, so its chevron locks while filtering
    await expect(coreToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(coreToggle).toBeDisabled();

    // Clearing filter unlocks chevrons again
    await searchInput.fill('');
    await expect(initToggle).toBeEnabled();
    await expect(coreToggle).toBeEnabled();

    expect(errors).toEqual([]);
  });

  test('loads all unloaded projects via Load all N projects banner while searching and opens Initiative DetailPanel with Child Rollup and Open Initiative', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const { projectIssueFetches } = await mockInitiativeWorkspace(page);

    await page.goto('/app?initiative=I-7');
    await expect(page.locator('tr[data-row-key="init:init-ops"]')).toBeVisible();
    expect(projectIssueFetches).toEqual([]);

    // Searching for an issue inside an unloaded project shows the "Load all N projects" banner
    await page.locator('th[data-column-key="task"]').getByTestId('search-toggle').click();
    const searchInput = page.locator('th[data-column-key="task"]').getByRole('searchbox', { name: 'Search items…' });
    await searchInput.fill('Telemetry');
    const loadAllBtn = page.getByTestId('load-all-projects-btn');
    await expect(loadAllBtn).toBeVisible();
    await expect(loadAllBtn).toContainText('Load all');

    await loadAllBtn.click();
    await expect.poll(() => projectIssueFetches).toContain('proj-ops-mvp');
    await expect(page.locator('tr[data-task-id="OPS-1"]')).toBeVisible();
    await expect(loadAllBtn).toHaveCount(0);

    // Clear search, open Initiative DetailPanel via 'i' shortcut on init:init-ops row
    await searchInput.fill('');
    const initOpsRow = page.locator('tr[data-row-key="init:init-ops"]');
    await initOpsRow.focus();
    await expect(initOpsRow).toBeFocused();
    await page.keyboard.press('i');

    const panel = page.getByRole('dialog');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Operations Software' })).toBeVisible();
    await expect(panel.getByText('Child Rollup')).toBeVisible();

    await panel.getByRole('button', { name: 'Open Initiative' }).click();
    await expect(page).toHaveURL(/initiative=init-ops/);
    await expect(page.locator('tr[data-row-key="proj:proj-ops-mvp"]')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('shows Concept B loading state without "No items to display" flash while directory/scope fetches are pending (IT-292)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await mockInitiativeWorkspace(page);

    await page.addInitScript(() => {
      const w = window as Window & { __emptyStateFlashed?: boolean };
      w.__emptyStateFlashed = false;
      const observer = new MutationObserver(() => {
        const text = document.body.innerText;
        if (text.includes('No items to display') || text.includes('No tasks to display')) {
          w.__emptyStateFlashed = true;
        }
      });
      document.addEventListener('DOMContentLoaded', () => {
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      });
    });

    for (const entry of [
      { url: '/app?scope=workspace', expectedRow: 'tr[data-row-key="init:init-root"]' },
      { url: '/app?initiative=init-root', expectedRow: 'tr[data-row-key="proj:proj-core"]' },
      { url: '/app?project=proj-core', expectedRow: 'tr[data-task-id="CORE-1"]' },
      { url: '/app?scope=none', expectedRow: null },
    ]) {
      let releaseDirectory!: () => void;
      const directoryGate = new Promise<void>((resolve) => {
        releaseDirectory = resolve;
      });
      let directoryHeld = false;

      const gateHandler = async (route: Route) => {
        const payload = route.request().postDataJSON() as { query?: string } | null;
        if (payload?.query?.includes('InitiativesDirectory') && !directoryHeld) {
          directoryHeld = true;
          await directoryGate;
        }
        await route.fallback();
      };

      await page.route('**/api/linear/graphql', gateHandler);

      await page.goto(entry.url);

      // Concept B: 2px header progress bar + centered Linear status region appear immediately
      await expect(page.getByTestId('header-loading-bar')).toBeVisible();
      const statusRegion = page.locator('main [role="status"]');
      await expect(statusRegion).toBeVisible();
      await expect(statusRegion).toContainText('Fetching schedule from Linear…');
      await expect(statusRegion).toContainText('Syncing projects, milestones, and dependencies');
      await expect(page.getByText('No items to display')).toHaveCount(0);
      await expect(page.getByText('No tasks to display')).toHaveCount(0);

      // Release directory fetch -> loading clears cleanly
      releaseDirectory();
      await expect(page.getByTestId('header-loading-bar')).toHaveCount(0);
      await expect(statusRegion).toHaveCount(0);

      if (entry.expectedRow) {
        await expect(page.locator(entry.expectedRow)).toBeVisible();
        const flashed = await page.evaluate(
          () => (window as Window & { __emptyStateFlashed?: boolean }).__emptyStateFlashed,
        );
        expect(flashed).toBe(false);
      } else {
        // ?scope=none has no standalone projects in mockInitiativeWorkspace -> settles to empty state only AFTER fetch
        await expect(page.getByText('No items to display')).toBeVisible();
      }

      await page.unroute('**/api/linear/graphql', gateHandler);
    }

    expect(errors).toEqual([]);
  });

  test('expands all initiatives, lazy-loads unloaded projects, auto-expands parent issues, and collapses all in Initiative view (IT-291)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const { projectIssueFetches } = await mockInitiativeWorkspace(page);

    await page.goto('/app?initiative=I-7');

    await expect(page.locator('tr[data-row-key="init:init-ops"]')).toBeVisible();
    await expect(page.locator('tr[data-row-key="proj:proj-core"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="OPS-2"]')).toHaveCount(0);
    await expect.poll(() => projectIssueFetches).toEqual([]);

    const expandAllBtn = page.getByTestId('expand-collapse-all');
    await expect(expandAllBtn).toHaveAttribute('aria-label', 'Expand all rows');
    await expect(expandAllBtn).toHaveAttribute('title', 'Expand all rows (loads unloaded projects)');

    await expandAllBtn.click();
    await expect.poll(() => [...projectIssueFetches].sort()).toEqual(['proj-core', 'proj-ops-mvp']);
    await expect(page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="OPS-1"]')).toBeVisible();
    await expect(page.locator('tr[data-task-id="OPS-2"]')).toBeVisible();
    await expect(expandAllBtn).toHaveAttribute('aria-label', 'Collapse all rows');

    await expandAllBtn.click();
    await expect(expandAllBtn).toHaveAttribute('aria-label', 'Expand all rows');
    await expect(page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"]')).toHaveCount(0);
    await expect(page.locator('tr[data-task-id="OPS-1"]')).toHaveCount(0);
    await expect(page.locator('tr[data-task-id="OPS-2"]')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('renders read-only finish-to-start project dependency arrows, rolls up onto collapsed initiatives, and ignores Delete (IT-226)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const { relationDeletes } = await mockInitiativeWorkspace(page, {
      projectOverrides: {
        'proj-core': { startDate: '2026-10-15' },
      },
      projectRelations: [
        {
          id: 'prel-fs',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-core',
          anchorType: 'end',
          relatedAnchorType: 'start',
        },
        {
          // Milestone-anchored relation stays ignored until IT-231
          id: 'prel-ms',
          projectId: 'proj-core',
          relatedProjectId: 'proj-ops-mvp',
          anchorType: 'milestone',
          relatedAnchorType: 'start',
          projectMilestoneId: 'ms-1',
        },
      ],
    });

    await page.goto('/app?initiative=init-root');

    // Expand Operations Software so Ops MVP and Shared Core are both visible
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    await expect(page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"]')).toBeVisible();
    await expect(page.locator('tr[data-row-key="proj:proj-core"]')).toBeVisible();

    const projectArrow = (from: string, to: string) =>
      page.locator(`svg path[data-arrow-kind="project"][data-arrow-source="${from}"][data-arrow-target="${to}"]`);

    await expect(projectArrow('init:init-ops/proj:proj-ops-mvp', 'proj:proj-core')).toHaveCount(1);
    await expect(projectArrow('init:init-ops/proj:proj-ops-mvp', 'proj:proj-core')).toHaveAttribute(
      'stroke-dasharray',
      '4 3',
    );
    await expect(projectArrow('init:init-ops/proj:proj-ops-mvp', 'proj:proj-core')).toHaveAttribute(
      'data-read-only',
      'true',
    );
    // Non-FS start->start relation is NOT rendered
    await expect(projectArrow('proj:proj-core', 'init:init-ops/proj:proj-ops-mvp')).toHaveCount(0);

    // Clicking / selecting the project arrow highlights both endpoints and carries read-only ARIA label
    const hitTarget = page.locator(
      'svg path[data-arrow-kind="project"][data-arrow-hit-target="init:init-ops/proj:proj-ops-mvp->proj:proj-core"]',
    );
    await expect(hitTarget).toHaveAttribute(
      'aria-label',
      'Project dependency: Ops MVP (end) → Shared Core (start) (read-only)',
    );
    const clickPoint = await hitTarget.evaluate((el) => {
      const path = el as unknown as SVGPathElement;
      const scroller = document.getElementById('gantt-export-target');
      const frozenWidth = Array.from(
        document.querySelectorAll<HTMLElement>('#gantt-export-target thead th[data-frozen="true"]'),
      ).reduce((sum, th) => sum + th.getBoundingClientRect().width, 0);
      const mid = path.getPointAtLength(path.getTotalLength() / 2);
      if (scroller) {
        const visibleTimelineWidth = Math.max(100, scroller.clientWidth - frozenWidth);
        scroller.scrollLeft = Math.max(0, mid.x - frozenWidth - visibleTimelineWidth / 2);
      }
      const matrix = path.getScreenCTM();
      if (!matrix) throw new Error('Missing CTM');
      return { x: mid.x * matrix.a + matrix.e, y: mid.y * matrix.d + matrix.f };
    });
    await page.mouse.click(clickPoint.x, clickPoint.y);

    await expect(projectArrow('init:init-ops/proj:proj-ops-mvp', 'proj:proj-core')).toHaveAttribute(
      'data-selected',
      'true',
    );
    await expect(page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"]')).toHaveAttribute(
      'data-highlighted',
      'true',
    );
    await expect(page.locator('tr[data-row-key="proj:proj-core"]')).toHaveAttribute('data-highlighted', 'true');

    // Delete & Backspace are safe no-ops on read-only project arrows
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    await expect(projectArrow('init:init-ops/proj:proj-ops-mvp', 'proj:proj-core')).toHaveCount(1);
    expect(relationDeletes).toEqual([]);

    // Collapsing Operations Software rolls the project arrow up onto init:init-ops -> proj:proj-core
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    await expect(projectArrow('init:init-ops', 'proj:proj-core')).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test('flags violated project dependencies with orange dashed conflict arrow, tooltip count, and row warning while skipping completed/canceled/missing-date projects (IT-228)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await mockInitiativeWorkspace(page, {
      extraProjectCount: 2,
      projectOverrides: {
        // Active violated target: Shared Core starts 2026-02-01 <= Ops MVP targetDate 2026-09-30
        // Completed project: Workstream 01 must NOT be flagged even with overlapping dates
        'proj-extra-1': {
          startDate: '2026-04-01',
          targetDate: '2027-02-01',
          status: { id: 'ps-completed', name: 'Completed', type: 'completed' },
          completedAt: '2026-11-01T00:00:00Z',
        },
        // Missing startDate project: Workstream 02 must NOT be flagged
        'proj-extra-2': {
          startDate: null,
          targetDate: '2027-02-01',
        },
      },
      projectRelations: [
        {
          id: 'prel-violated',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-core',
          anchorType: 'end',
          relatedAnchorType: 'start',
        },
        {
          id: 'prel-completed',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-extra-1',
          anchorType: 'end',
          relatedAnchorType: 'start',
        },
        {
          id: 'prel-missing-start',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-extra-2',
          anchorType: 'end',
          relatedAnchorType: 'start',
        },
      ],
    });

    await page.goto('/app?initiative=init-root');
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    await expect(page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"]')).toBeVisible();
    await expect(page.locator('tr[data-row-key="proj:proj-core"]')).toBeVisible();

    const violatedArrow = page.locator(
      'svg path[data-arrow-kind="project"][data-arrow-source="init:init-ops/proj:proj-ops-mvp"][data-arrow-target="proj:proj-core"]',
    );
    await expect(violatedArrow).toHaveAttribute('stroke', '#f97316');
    await expect(violatedArrow).toHaveAttribute('stroke-dasharray', '8 4');

    const violatedHit = page.locator(
      'svg path[data-arrow-kind="project"][data-arrow-hit-target="init:init-ops/proj:proj-ops-mvp->proj:proj-core"]',
    );
    await expect(violatedHit).toHaveAttribute(
      'aria-label',
      'Project dependency: Ops MVP (end) → Shared Core (start) (conflict) (read-only)',
    );

    // Target project row carries the warning icon naming the blocker project
    await expect(
      page.locator('tr[data-row-key="proj:proj-core"] [role="img"][aria-label*="dependency may be violated"]'),
    ).toHaveAttribute('aria-label', 'Starts before Ops MVP is due — dependency may be violated');

    // Completed and missing-date projects remain unflagged
    const completedArrow = page.locator(
      'svg path[data-arrow-kind="project"][data-arrow-source="init:init-ops/proj:proj-ops-mvp"][data-arrow-target="proj:proj-extra-1"]',
    );
    await expect(completedArrow).toHaveAttribute('stroke-dasharray', '4 3');
    await expect(completedArrow).not.toHaveAttribute('stroke', '#f97316');
    await expect(
      page.locator('tr[data-row-key="proj:proj-extra-1"] [role="img"][aria-label*="dependency may be violated"]'),
    ).toHaveCount(0);
    await expect(
      page.locator('tr[data-row-key="proj:proj-extra-2"] [role="img"][aria-label*="dependency may be violated"]'),
    ).toHaveCount(0);

    // Rolled-up arrow onto collapsed Operations Software also reflects the conflict
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    const rolledUpArrow = page.locator(
      'svg path[data-arrow-kind="project"][data-arrow-source="init:init-ops"][data-arrow-target="proj:proj-core"]',
    );
    await expect(rolledUpArrow).toHaveAttribute('stroke', '#f97316');
    await expect(rolledUpArrow).toHaveAttribute('stroke-dasharray', '8 4');

    expect(errors).toEqual([]);
  });

  test('surfaces project dependencies in Blocked by / Blocks cells as read-only project names, shows anchor tooltips, and documents project dependencies in Legend (IT-229)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await mockInitiativeWorkspace(page, {
      projectRelations: [
        {
          id: 'prel-fs',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-core',
          anchorType: 'end',
          relatedAnchorType: 'start',
        },
      ],
    });

    await page.goto('/app?initiative=init-root');
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    await expect(page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"]')).toBeVisible();
    await expect(page.locator('tr[data-row-key="proj:proj-core"]')).toBeVisible();

    // Enable Blocked by and Blocks columns in ColumnPicker
    await page.getByRole('button', { name: 'Choose columns' }).click();
    const picker = page.getByRole('group', { name: 'Columns' });
    await expect(picker).toBeVisible();
    await picker.getByRole('checkbox', { name: 'Blocked by' }).check();
    await picker.getByRole('checkbox', { name: 'Blocks' }).check();
    await page.keyboard.press('Escape');

    const opsRowKey = 'init:init-ops/proj:proj-ops-mvp';
    const coreRowKey = 'proj:proj-core';
    const opsBlocksCell = page.locator(`[data-blocks-cell="${opsRowKey}"]`);
    const opsBlockedByCell = page.locator(`[data-blocked-by-cell="${opsRowKey}"]`);
    const coreBlockedByCell = page.locator(`[data-blocked-by-cell="${coreRowKey}"]`);
    const coreBlocksCell = page.locator(`[data-blocks-cell="${coreRowKey}"]`);

    await expect(opsBlocksCell).toHaveText('Shared Core');
    await expect(opsBlockedByCell).toHaveText('—');
    await expect(coreBlockedByCell).toHaveText('Ops MVP');
    await expect(coreBlocksCell).toHaveText('—');

    // Read-only: no interactive edit button / popover on project dependency cells
    await expect(coreBlockedByCell.locator('button')).toHaveCount(0);
    await coreBlockedByCell.click();
    await expect(page.getByRole('listbox')).toHaveCount(0);

    // Violated blocker name gets conflict highlight class
    await expect(coreBlockedByCell.locator('span.text-high')).toHaveText('Ops MVP');

    // Initiative rows keep em-dash
    await expect(page.locator('[data-blocked-by-cell="init:init-ops"]')).toHaveText('—');
    await expect(page.locator('[data-blocks-cell="init:init-ops"]')).toHaveText('—');

    // Arrow tooltip & ARIA label include both anchors
    const arrowHit = page.locator(
      `svg path[data-arrow-kind="project"][data-arrow-hit-target="${opsRowKey}->${coreRowKey}"]`,
    );
    await expect(arrowHit).toHaveAttribute(
      'aria-label',
      'Project dependency: Ops MVP (end) → Shared Core (start) (conflict) (read-only)',
    );

    // Legend includes the shared Cross-project / Project entry
    await page.getByTestId('legend-button').click();
    await expect(page.getByTestId('chart-legend')).toContainText('Cross-project / Project');

    expect(errors).toEqual([]);
  });

  test('renders start->start, end->end, and start->end project dependency arrows with correct edges, conflict styling, and collapse roll-up (IT-227)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await mockInitiativeWorkspace(page, {
      extraProjectCount: 2,
      projectOverrides: {
        // Ops MVP: 2026-03-01 -> 2026-09-30
        // Shared Core: 2026-03-15 -> 2027-06-30 (healthy start->start)
        // Workstream 01: 2026-01-05 -> 2026-08-01 (violated end->end)
        // Workstream 02: 2026-01-05 -> 2026-04-01 (healthy start->end: 2026-04-01 >= 2026-03-01)
        'proj-core': { startDate: '2026-03-15' },
        'proj-extra-1': { startDate: '2026-01-05', targetDate: '2026-08-01' },
        'proj-extra-2': { startDate: '2026-01-05', targetDate: '2026-04-01' },
      },
      projectRelations: [
        {
          id: 'prel-ss',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-core',
          anchorType: 'start',
          relatedAnchorType: 'start',
        },
        {
          id: 'prel-ee',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-extra-1',
          anchorType: 'end',
          relatedAnchorType: 'end',
        },
        {
          id: 'prel-sf',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-extra-2',
          anchorType: 'start',
          relatedAnchorType: 'end',
        },
      ],
    });

    await page.goto('/app?initiative=init-root');
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    const opsKey = 'init:init-ops/proj:proj-ops-mvp';
    const coreKey = 'proj:proj-core';
    const extraKey = 'proj:proj-extra-1';
    const extra2Key = 'proj:proj-extra-2';
    await expect(page.locator(`tr[data-row-key="${opsKey}"]`)).toBeVisible();
    await expect(page.locator(`tr[data-row-key="${coreKey}"]`)).toBeVisible();
    await expect(page.locator(`tr[data-row-key="${extraKey}"]`)).toBeVisible();
    await expect(page.locator(`tr[data-row-key="${extra2Key}"]`)).toBeVisible();

    const ssArrow = page.locator(
      `svg path[data-arrow-kind="project"][data-arrow-source="${opsKey}"][data-arrow-target="${coreKey}"]`,
    );
    await expect(ssArrow).toHaveAttribute('data-arrow-from-side', 'left');
    await expect(ssArrow).toHaveAttribute('data-arrow-to-side', 'left');
    await expect(ssArrow).toHaveAttribute('stroke-dasharray', '4 3');
    await expect(
      page.locator(`svg path[data-arrow-kind="project"][data-arrow-hit-target="${opsKey}->${coreKey}"]`),
    ).toHaveAttribute('aria-label', 'Project dependency: Ops MVP (start) → Shared Core (start) (read-only)');

    const eeArrow = page.locator(
      `svg path[data-arrow-kind="project"][data-arrow-source="${opsKey}"][data-arrow-target="${extraKey}"]`,
    );
    await expect(eeArrow).toHaveAttribute('data-arrow-from-side', 'right');
    await expect(eeArrow).toHaveAttribute('data-arrow-to-side', 'right');
    await expect(eeArrow).toHaveAttribute('stroke', '#f97316');
    await expect(eeArrow).toHaveAttribute('stroke-dasharray', '8 4');
    await expect(
      page.locator(`svg path[data-arrow-kind="project"][data-arrow-hit-target="${opsKey}->${extraKey}"]`),
    ).toHaveAttribute('aria-label', 'Project dependency: Ops MVP (end) → Workstream 01 (end) (conflict) (read-only)');

    const sfArrow = page.locator(
      `svg path[data-arrow-kind="project"][data-arrow-source="${opsKey}"][data-arrow-target="${extra2Key}"]`,
    );
    await expect(sfArrow).toHaveAttribute('data-arrow-from-side', 'left');
    await expect(sfArrow).toHaveAttribute('data-arrow-to-side', 'right');
    await expect(sfArrow).toHaveAttribute('stroke-dasharray', '4 3');
    await expect(
      page.locator(`svg path[data-arrow-kind="project"][data-arrow-hit-target="${opsKey}->${extra2Key}"]`),
    ).toHaveAttribute('aria-label', 'Project dependency: Ops MVP (start) → Workstream 02 (end) (read-only)');

    // Collapse Operations Software -> arrows roll up onto init:init-ops with preserved anchor sides
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    const rolledSs = page.locator(
      `svg path[data-arrow-kind="project"][data-arrow-source="init:init-ops"][data-arrow-target="${coreKey}"]`,
    );
    await expect(rolledSs).toHaveAttribute('data-arrow-from-side', 'left');
    await expect(rolledSs).toHaveAttribute('data-arrow-to-side', 'left');

    expect(errors).toEqual([]);
  });

  test('covers sibling project arrows, multi-member rolled-up conflict counts, connection-dot absence & drop rejection on project/initiative bars, and milestone-anchored arrows (IT-230, IT-231)', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const { relationCreates, relationDeletes } = await mockInitiativeWorkspace(page, {
      extraProjectCount: 2,
      projectOverrides: {
        // Ops MVP: 2026-03-01 -> 2026-09-30 (ms-ops-1 @ 2026-07-15)
        // Shared Core: 2026-10-15 -> 2027-06-30 (ms-core-1 @ 2027-03-01)
        // Workstream 01 (sibling under init-root): 2027-08-01 -> 2027-11-30 (ms-extra-1 @ 2026-06-01 violated vs ms-ops-1)
        // Workstream 02 (under init-ops): 2026-04-01 -> 2026-11-15 (violated end->start vs Shared Core 2026-10-15)
        'proj-core': { startDate: '2026-10-15' },
        'proj-extra-1': {
          startDate: '2027-08-01',
          targetDate: '2027-11-30',
          milestones: [{ id: 'ms-extra-1', name: 'Early Gate', targetDate: '2026-06-01' }],
        },
        'proj-extra-2': {
          startDate: '2026-04-01',
          targetDate: '2026-11-15',
          initiatives: { nodes: [{ id: 'init-ops' }] },
        },
      },
      projectRelations: [
        {
          // Sibling project-to-project arrow under init-root (Shared Core -> Workstream 01)
          id: 'prel-sibling-fs',
          projectId: 'proj-core',
          relatedProjectId: 'proj-extra-1',
          anchorType: 'end',
          relatedAnchorType: 'start',
        },
        {
          // Rolled-up member 1 (healthy: Ops MVP ends 2026-09-30 < Shared Core 2026-10-15)
          id: 'prel-ops-core-fs',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-core',
          anchorType: 'end',
          relatedAnchorType: 'start',
        },
        {
          // Rolled-up member 2 (violated: Workstream 02 ends 2026-11-15 >= Shared Core 2026-10-15)
          id: 'prel-extra2-core-fs',
          projectId: 'proj-extra-2',
          relatedProjectId: 'proj-core',
          anchorType: 'end',
          relatedAnchorType: 'start',
        },
        {
          // Milestone -> milestone healthy (2027-03-01 >= 2026-07-15)
          id: 'prel-ms-ok',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-core',
          anchorType: 'milestone',
          relatedAnchorType: 'milestone',
          projectMilestoneId: 'ms-ops-1',
          relatedProjectMilestoneId: 'ms-core-1',
        },
        {
          // Milestone -> milestone violated (2026-06-01 < 2026-07-15)
          id: 'prel-ms-bad',
          projectId: 'proj-ops-mvp',
          relatedProjectId: 'proj-extra-1',
          anchorType: 'milestone',
          relatedAnchorType: 'milestone',
          projectMilestoneId: 'ms-ops-1',
          relatedProjectMilestoneId: 'ms-extra-1',
        },
      ],
    });

    await page.goto('/app?initiative=init-root');

    // Expand Operations Software and Ops MVP so project bars, initiative bars, sibling projects, and OPS-1 are visible
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    const opsKey = 'init:init-ops/proj:proj-ops-mvp';
    const coreKey = 'proj:proj-core';
    const extraKey = 'proj:proj-extra-1';
    await page.locator(`[data-collapse-toggle="${opsKey}"]`).click();
    await expect(page.locator('tr[data-task-id="OPS-1"]')).toBeVisible();

    // 1. Sibling project-to-project arrow renders between Shared Core and Workstream 01
    await expect(
      page.locator(
        `svg path[data-arrow-kind="project"][data-arrow-source="${coreKey}"][data-arrow-target="${extraKey}"]`,
      ),
    ).toHaveCount(1);

    // 2. Row-scoped check: issue row exposes 2 connect dots while project & initiative rows expose 0
    await expect(page.locator('tr[data-task-id="OPS-1"] [data-connect-dot]')).toHaveCount(2);
    await expect(page.locator(`tr[data-row-key="${opsKey}"] [data-connect-dot]`)).toHaveCount(0);
    await expect(page.locator(`tr[data-row-key="${coreKey}"] [data-connect-dot]`)).toHaveCount(0);
    await expect(page.locator('tr[data-row-key="init:init-ops"] [data-connect-dot]')).toHaveCount(0);

    // Helper: scroll an element's horizontal center into the visible non-frozen timeline area
    const scrollIntoVisibleTimeline = async (selector: string): Promise<{ x: number; y: number }> => {
      const pt = await page.evaluate((sel) => {
        const el = document.querySelector<HTMLElement>(sel);
        const scroller = document.getElementById('gantt-export-target');
        if (!el || !scroller) throw new Error(`Missing ${sel} or scroller`);
        const frozenWidth = Array.from(scroller.querySelectorAll<HTMLElement>('thead th[data-frozen="true"]')).reduce(
          (sum, th) => sum + th.getBoundingClientRect().width,
          0,
        );
        const sRect = scroller.getBoundingClientRect();
        const eRect = el.getBoundingClientRect();
        const visLeft = sRect.left + frozenWidth + 20;
        const visRight = sRect.right - 20;
        const targetCenter = eRect.left + eRect.width / 2;
        if (targetCenter < visLeft || targetCenter > visRight) {
          const visibleWidth = Math.max(80, visRight - visLeft);
          scroller.scrollLeft = Math.max(0, scroller.scrollLeft + (targetCenter - (visLeft + visibleWidth / 2)));
        }
        const nextRect = el.getBoundingClientRect();
        const clampedX = Math.max(visLeft, Math.min(visRight, nextRect.left + nextRect.width / 2));
        return { x: clampedX, y: nextRect.top + nextRect.height / 2 };
      }, selector);
      return pt;
    };

    // 3. Dragging an issue connect dot onto both a project bar and an initiative bar activates preview and rejects drop
    const ops1Bar = page.locator('[data-task-bar="OPS-1"]');
    const coreBar = page.locator(`[data-task-bar="${coreKey}"]`);
    const initOpsBar = page.locator('[data-task-bar="init:init-ops"]');
    const connectPreview = page.locator('[data-connect-preview]');

    for (const [targetSel, targetBar] of [
      [`[data-task-bar="${coreKey}"]`, coreBar],
      ['[data-task-bar="init:init-ops"]', initOpsBar],
    ] as const) {
      await scrollIntoVisibleTimeline('[data-task-bar="OPS-1"]');
      await ops1Bar.hover();
      const dotBox = await page.locator('[data-task-id="OPS-1"] [data-connect-dot="blocks"]').boundingBox();
      expect(dotBox).not.toBeNull();
      if (!dotBox) return;

      await page.mouse.move(dotBox.x + dotBox.width / 2, dotBox.y + dotBox.height / 2);
      await page.mouse.down();
      const dropPt = await scrollIntoVisibleTimeline(targetSel);
      await page.mouse.move(dropPt.x, dropPt.y, { steps: 5 });
      await expect(connectPreview).toBeVisible();
      await expect(targetBar).not.toHaveClass(/(?:^|\s)ring-accent(?:\s|$)|brightness-110|ring-urgent/);
      await expect(targetBar).not.toHaveAttribute('data-connect-cycle', 'true');
      await page.mouse.up();
      await expect(connectPreview).toHaveCount(0);
    }
    expect(relationCreates).toEqual([]);
    await expect(page.locator('svg path[data-arrow-kind="issue"][data-arrow-source="OPS-1"]')).toHaveCount(0);

    // 4. Milestone-anchored project dependency arrows render onto milestone diamonds (healthy & violated)
    const msOkSrc = `${opsKey}::ms:ms-ops-1`;
    const msOkDst = `${coreKey}::ms:ms-core-1`;
    const msBadDst = `${extraKey}::ms:ms-extra-1`;

    const okArrow = page.locator(
      `svg path[data-arrow-kind="project"][data-arrow-source="${msOkSrc}"][data-arrow-target="${msOkDst}"]`,
    );
    const badArrow = page.locator(
      `svg path[data-arrow-kind="project"][data-arrow-source="${msOkSrc}"][data-arrow-target="${msBadDst}"]`,
    );
    await expect(okArrow).toHaveCount(1);
    await expect(okArrow).toHaveAttribute('stroke-dasharray', '4 3');
    await expect(okArrow).toHaveAttribute('data-read-only', 'true');
    await expect(
      page.locator(`svg path[data-arrow-kind="project"][data-arrow-hit-target="${msOkSrc}->${msOkDst}"]`),
    ).toHaveAttribute(
      'aria-label',
      'Project dependency: Ops MVP · Ops Beta (milestone) → Shared Core · Core GA (milestone) (read-only)',
    );

    await expect(badArrow).toHaveCount(1);
    await expect(badArrow).toHaveAttribute('stroke', '#f97316');
    await expect(badArrow).toHaveAttribute('stroke-dasharray', '8 4');
    await expect(
      page.locator(`svg path[data-arrow-kind="project"][data-arrow-hit-target="${msOkSrc}->${msBadDst}"]`),
    ).toHaveAttribute(
      'aria-label',
      'Project dependency: Ops MVP · Ops Beta (milestone) → Workstream 01 · Early Gate (milestone) (conflict) (read-only)',
    );

    // Selecting a milestone-anchored arrow highlights both project rows and Delete/Backspace is a read-only no-op
    const okHit = page.locator(`svg path[data-arrow-kind="project"][data-arrow-hit-target="${msOkSrc}->${msOkDst}"]`);
    const clickPt = await okHit.evaluate((el) => {
      const path = el as unknown as SVGPathElement;
      const scroller = document.getElementById('gantt-export-target');
      const frozenWidth = Array.from(
        document.querySelectorAll<HTMLElement>('#gantt-export-target thead th[data-frozen="true"]'),
      ).reduce((sum, th) => sum + th.getBoundingClientRect().width, 0);
      const mid = path.getPointAtLength(path.getTotalLength() / 2);
      if (scroller) {
        const visibleTimelineWidth = Math.max(100, scroller.clientWidth - frozenWidth);
        scroller.scrollLeft = Math.max(0, mid.x - frozenWidth - visibleTimelineWidth / 2);
      }
      const matrix = path.getScreenCTM();
      if (!matrix) throw new Error('Missing CTM');
      return { x: mid.x * matrix.a + matrix.e, y: mid.y * matrix.d + matrix.f };
    });
    await page.mouse.click(clickPt.x, clickPt.y);
    await expect(okArrow).toHaveAttribute('data-selected', 'true');
    await expect(page.locator(`tr[data-row-key="${opsKey}"]`)).toHaveAttribute('data-highlighted', 'true');
    await expect(page.locator(`tr[data-row-key="${coreKey}"]`)).toHaveAttribute('data-highlighted', 'true');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    await expect(okArrow).toHaveCount(1);
    expect(relationDeletes).toEqual([]);

    // 5. Collapsing Operations Software rolls up multi-member conflict count AND milestone-anchored arrows onto init:init-ops
    await page.locator('[data-collapse-toggle="init:init-ops"]').click();
    await expect(
      page.locator(`svg path[data-arrow-kind="project"][data-arrow-hit-target="init:init-ops->${coreKey}"]`),
    ).toHaveAttribute(
      'aria-label',
      'Project dependency: 2 project dependencies (1 conflict): Operations Software (end) → Shared Core (start) (read-only)',
    );
    await expect(
      page.locator(
        `svg path[data-arrow-kind="project"][data-arrow-source="init:init-ops"][data-arrow-target="${msOkDst}"]`,
      ),
    ).toHaveCount(1);
    const rolledBadMs = page.locator(
      `svg path[data-arrow-kind="project"][data-arrow-source="init:init-ops"][data-arrow-target="${msBadDst}"]`,
    );
    await expect(rolledBadMs).toHaveAttribute('stroke', '#f97316');
    await expect(rolledBadMs).toHaveAttribute('stroke-dasharray', '8 4');

    expect(errors).toEqual([]);
  });
});
