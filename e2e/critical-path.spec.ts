import { expect, test } from '@playwright/test';
import {
  blockFonts,
  bootApp,
  createScheduleMock,
  gqlIssue,
  gqlProject,
  mockLinearGraphql,
  trackErrors,
} from './helpers/index.js';

function nextWeekDayIso(offsetFromNextMonday: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = d.getDay();
  const diffToNextMonday = day === 0 ? 1 : 8 - day;
  d.setDate(d.getDate() + diffToNextMonday + offsetFromNextMonday);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test.describe('Critical Path highlighting (IT-287)', () => {
  test.beforeEach(async ({ page }) => {
    await blockFonts(page);
  });

  test('toggles Critical Path mode, highlights zero-float bars and arrows, dims non-critical bars opaquely across dark and light themes', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const scheduleMock = createScheduleMock();

    const mon1 = nextWeekDayIso(0);
    const tue1 = nextWeekDayIso(1);
    const wed1 = nextWeekDayIso(2);
    const fri1 = nextWeekDayIso(4);
    const mon2 = nextWeekDayIso(7);
    const tue2 = nextWeekDayIso(8);
    const fri2 = nextWeekDayIso(11);

    await bootApp(page, { theme: 'dark' });
    await mockLinearGraphql(page, {
      scheduleMock,
      handlers: {
        viewer: () => ({ viewer: { id: 'usr-1', name: 'Andrew Phillips' } }),
        projects: () => ({ projects: { nodes: [{ id: 'proj-1', name: 'Critical Demo' }] } }),
        projectExternalLinks: () => ({ project: { url: null, externalLinks: { nodes: [] } } }),
        project: () =>
          gqlProject({
            name: 'Critical Demo',
            startDate: mon1,
            targetDate: fri2,
            issues: [
              gqlIssue({
                id: 'uuid-1',
                identifier: 'ENG-101',
                title: 'Spec architecture',
                description: `[start:${mon1}]`,
                dueDate: tue1,
                state: { name: 'In Progress', type: 'started' },
              }),
              gqlIssue({
                id: 'uuid-2',
                identifier: 'ENG-102',
                title: 'Long-pole fabrication',
                description: `[start:${wed1}]`,
                dueDate: fri1,
                state: { name: 'Todo', type: 'unstarted' },
              }),
              gqlIssue({
                id: 'uuid-3',
                identifier: 'ENG-103',
                title: 'Quick review',
                description: `[start:${wed1}]`,
                dueDate: wed1,
                state: { name: 'In Progress', type: 'started' },
              }),
              gqlIssue({
                id: 'uuid-4',
                identifier: 'ENG-104',
                title: 'Final integration',
                description: `[start:${mon2}]`,
                dueDate: tue2,
                state: { name: 'Todo', type: 'unstarted' },
              }),
              gqlIssue({
                id: 'uuid-5',
                identifier: 'ENG-105',
                title: 'Completed prep',
                description: `[start:${mon1}]`,
                dueDate: fri2,
                state: { name: 'Done', type: 'completed' },
                completedAt: `${mon1}T12:00:00Z`,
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
                    { type: 'blocks', relatedIssue: { identifier: 'ENG-103' } },
                  ],
                },
                children: { nodes: [] },
              },
              {
                id: 'uuid-2',
                identifier: 'ENG-102',
                relations: {
                  nodes: [
                    { type: 'blocked_by', relatedIssue: { identifier: 'ENG-101' } },
                    { type: 'blocks', relatedIssue: { identifier: 'ENG-104' } },
                  ],
                },
                children: { nodes: [] },
              },
              {
                id: 'uuid-3',
                identifier: 'ENG-103',
                relations: {
                  nodes: [
                    { type: 'blocked_by', relatedIssue: { identifier: 'ENG-101' } },
                    { type: 'blocks', relatedIssue: { identifier: 'ENG-104' } },
                  ],
                },
                children: { nodes: [] },
              },
              {
                id: 'uuid-4',
                identifier: 'ENG-104',
                relations: {
                  nodes: [
                    { type: 'blocked_by', relatedIssue: { identifier: 'ENG-102' } },
                    { type: 'blocked_by', relatedIssue: { identifier: 'ENG-103' } },
                  ],
                },
                children: { nodes: [] },
              },
              {
                id: 'uuid-5',
                identifier: 'ENG-105',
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
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-103"]')).toBeVisible();

    const toggle = page.getByTestId('critical-path-toggle');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveText('Critical Path');

    // Verify toggle sits immediately before Legend in Header
    const legendBtn = page.getByTestId('legend-button');
    const toggleBox = await toggle.boundingBox();
    const legendBox = await legendBtn.boundingBox();
    expect(toggleBox).not.toBeNull();
    expect(legendBox).not.toBeNull();
    if (toggleBox && legendBox) {
      expect(toggleBox.x + toggleBox.width).toBeLessThanOrEqual(legendBox.x + 1);
    }

    // Activate Critical Path mode
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    // Critical chain: ENG-101 -> ENG-102 -> ENG-104
    for (const id of ['ENG-101', 'ENG-102', 'ENG-104']) {
      const bar = page.locator(`[data-task-bar="${id}"]`);
      await expect(bar).toHaveAttribute('data-critical', 'true');
      await expect(bar).toHaveClass(/ring-2/);
      await expect(bar).toHaveClass(/ring-critical/);
    }
    await expect(page.locator('[data-task-bar="ENG-101"]')).toHaveClass(/bar-in-progress/);
    await expect(page.locator('[data-task-bar="ENG-102"]')).toHaveClass(/bar-not-started/);

    // Non-critical bars (slack ENG-103 and Done ENG-105) use opaque muted slate with zero opacity-* dimming
    for (const id of ['ENG-103', 'ENG-105']) {
      const bar = page.locator(`[data-task-bar="${id}"]`);
      await expect(bar).toHaveAttribute('data-critical-dimmed', 'true');
      await expect(bar).toHaveClass(/bar-dimmed/);
      const styles = await bar.evaluate((el) => {
        const cs = window.getComputedStyle(el);
        return {
          backgroundColor: cs.backgroundColor,
          color: cs.color,
          opacity: cs.opacity,
          className: el.getAttribute('class') ?? '',
        };
      });
      expect(styles.opacity).toBe('1');
      expect(styles.className).not.toMatch(/\bopacity-\d+/);
      expect(styles.backgroundColor).toBe('rgb(50, 53, 62)');
      expect(styles.color).toBe('rgb(255, 255, 255)');
    }

    // Critical arrows promoted to foreground (stroke-width 2.5), slack arrows in background group (opacity 0.18)
    await expect(page.locator('path[data-arrow-source="ENG-101"][data-arrow-target="ENG-102"]')).toHaveAttribute(
      'data-critical',
      'true',
    );
    await expect(page.locator('path[data-arrow-source="ENG-101"][data-arrow-target="ENG-102"]')).toHaveAttribute(
      'stroke-width',
      '2.5',
    );
    await expect(page.locator('path[data-arrow-source="ENG-102"][data-arrow-target="ENG-104"]')).toHaveAttribute(
      'data-critical',
      'true',
    );
    const bgGroup = page.locator('g[data-arrow-group="background"]');
    await expect(bgGroup).toHaveAttribute('opacity', '0.18');
    await expect(bgGroup.locator('path[data-arrow-source="ENG-101"][data-arrow-target="ENG-103"]')).toHaveCount(1);
    await expect(bgGroup.locator('path[data-arrow-source="ENG-103"][data-arrow-target="ENG-104"]')).toHaveCount(1);

    // Switch to Light theme and verify opaque light slate #4b505c (rgb(75, 80, 92)) + #e11d48 critical arrow stroke
    await page.getByTitle('Account').click();
    await page.getByRole('button', { name: 'Light' }).click();
    await page.keyboard.press('Escape');

    const lightDimmedStyles = await page.locator('[data-task-bar="ENG-103"]').evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return { backgroundColor: cs.backgroundColor, color: cs.color, opacity: cs.opacity };
    });
    expect(lightDimmedStyles.opacity).toBe('1');
    expect(lightDimmedStyles.backgroundColor).toBe('rgb(75, 80, 92)');
    expect(lightDimmedStyles.color).toBe('rgb(255, 255, 255)');
    await expect(page.locator('path[data-arrow-source="ENG-101"][data-arrow-target="ENG-102"]')).toHaveAttribute(
      'stroke',
      '#e11d48',
    );

    // Toggle off restores normal schedule state styling
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('[data-task-bar="ENG-101"]')).not.toHaveAttribute('data-critical', 'true');
    await expect(page.locator('[data-task-bar="ENG-103"]')).toHaveClass(/bar-in-progress/);
    await expect(page.locator('g[data-arrow-group="background"]')).toHaveAttribute('opacity', '0.72');

    expect(errors).toEqual([]);
  });
});
