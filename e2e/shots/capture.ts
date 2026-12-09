import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import {
  blockFonts,
  bootApp,
  createScheduleMock,
  gqlIssue,
  gqlProject,
  isoOffsetDays,
  mockDaysOffApi,
  mockLinearGraphql,
  mondayOffset,
  openDaysOffDialog,
  startTagOffsetDays,
} from '../helpers/index.js';

type Theme = 'light' | 'dark';

interface ViewportSpec {
  width: number;
  height: number;
  label: string;
}

const VIEWPORTS: ViewportSpec[] = [
  { width: 1024, height: 900, label: '1024x900' },
  { width: 1440, height: 900, label: '1440x900' },
  { width: 1920, height: 1080, label: '1920x1080' },
];

const THEMES: Theme[] = ['dark', 'light'];
const OUT_DIR = resolve(process.cwd(), 'ux/shots');
const HAS_SYSTEM_CHROME = Boolean(process.env['CI']) || existsSync('/opt/google/chrome/chrome');

async function findFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        rej(new Error('Failed to bind ephemeral port'));
        return;
      }
      const { port } = addr;
      srv.close(() => {
        res(port);
      });
    });
  });
}

async function waitForServer(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

async function startServer(): Promise<{ baseUrl: string; proc: ChildProcess }> {
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn('node', ['server-dist/index.js'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      PORT: String(port),
      APP_ORIGIN: baseUrl,
      DEV_USER_EMAIL: 'dev@bluecore.energy',
      LINEAR_CLIENT_ID: 'test-client-id',
      LINEAR_CLIENT_SECRET: 'test-client-secret',
      LINEAR_REDIRECT_URI: `${baseUrl}/api/linear/callback`,
      STATIC_DIR: 'dist',
    },
  });

  await waitForServer(`${baseUrl}/api/me`);
  return { baseUrl, proc };
}

async function setupRichWorkspace(page: Page, theme: Theme, onboardingDone: boolean): Promise<void> {
  const mon = mondayOffset();
  const scheduleMock = createScheduleMock();
  await blockFonts(page);
  await bootApp(page, { theme, onboardingDone });

  await mockDaysOffApi(page, [
    {
      id: 'nwd-company-1',
      label: 'Company Summit',
      startDate: isoOffsetDays(mon + 3),
      endDate: isoOffsetDays(mon + 3),
      assigneeName: null,
    },
    {
      id: 'nwd-person-1',
      label: 'Nate PTO',
      startDate: isoOffsetDays(mon + 7),
      endDate: isoOffsetDays(mon + 8),
      assigneeName: 'Nate Jones',
    },
  ]);

  const issue = (
    n: number,
    title: string,
    priority: number,
    startOffset: number | null,
    dueOffset: number | null,
    assignee: string | null,
    parent: number | null,
    state: { name: string; type: string },
    description = '',
    milestoneId: string | null = null,
    completedAt: string | null = null,
  ) =>
    gqlIssue({
      id: `uuid-${n}`,
      identifier: `ENG-${n}`,
      title,
      description: startOffset !== null ? `${startTagOffsetDays(startOffset)}\n${description}` : description,
      dueDate: dueOffset !== null ? isoOffsetDays(dueOffset) : null,
      priority,
      state,
      completedAt,
      canceledAt: null,
      assignee: assignee ? { name: assignee } : null,
      projectMilestone: milestoneId ? { id: milestoneId } : null,
      parent: parent === null ? null : { id: `uuid-${parent}`, identifier: `ENG-${parent}` },
    });

  const relation = (n: number, blocks: number[], blockedBy: number[], children: number[]) => ({
    id: `uuid-${n}`,
    identifier: `ENG-${n}`,
    relations: {
      nodes: [
        ...blocks.map((b) => ({ type: 'blocks', relatedIssue: { identifier: `ENG-${b}` } })),
        ...blockedBy.map((b) => ({ type: 'blocked_by', relatedIssue: { identifier: `ENG-${b}` } })),
      ],
    },
    children: {
      nodes: children.map((c) => ({
        id: `uuid-${c}`,
        completedAt: c === 199 ? '2026-01-05T12:00:00Z' : null,
        state: c === 199 ? { name: 'Done', type: 'completed' } : { name: 'In Progress', type: 'started' },
      })),
    },
  });

  await mockLinearGraphql(page, {
    scheduleMock,
    handlers: {
      initiativesDirectory: () => ({
        initiatives: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
      }),
      projects: () => ({
        projects: {
          nodes: [
            { id: 'proj-1', name: 'BC15 Valve Program' },
            { id: 'proj-2', name: 'Telemetry Pipeline' },
          ],
        },
      }),
      projectStatuses: () => ({
        projectStatuses: {
          nodes: [
            { id: 'ps-planned', name: 'Planned', type: 'planned', position: 0 },
            { id: 'ps-started', name: 'In Progress', type: 'started', position: 1 },
            { id: 'ps-completed', name: 'Completed', type: 'completed', position: 2 },
          ],
        },
      }),
      externalProjectMilestones: () => ({ projects: { nodes: [] } }),
      projectExternalLinks: () => ({
        project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
      }),
      externalLinks: () => ({
        project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
      }),
      project: () =>
        gqlProject({
          name: 'BC15 Valve Program',
          startDate: isoOffsetDays(mon - 7),
          targetDate: isoOffsetDays(mon + 40),
          milestones: [
            {
              id: 'ms-1',
              name: 'Beta Release',
              description: 'Freeze actuator geometry and complete bench qualification.',
              targetDate: isoOffsetDays(mon + 4),
              sortOrder: 1,
              createdAt: '2026-01-01T00:00:00Z',
              updatedAt: '2026-01-02T00:00:00Z',
            },
            {
              id: 'ms-2',
              name: 'RC1',
              description: 'Release Candidate 1 sign-off.',
              targetDate: isoOffsetDays(mon + 9),
              sortOrder: 2,
              createdAt: '2026-01-01T00:00:00Z',
              updatedAt: '2026-01-02T00:00:00Z',
            },
          ],
          issues: [
            issue(
              200,
              'Valve qualification program',
              2,
              mon - 2,
              mon + 18,
              'Andrew Phillips',
              null,
              { name: 'In Progress', type: 'started' },
              'Coordinate actuator housing, thermal cycling, and qualification sign-off.',
              'ms-1',
            ),
            issue(
              201,
              'Valve seat thermal FEA',
              1,
              mon - 1,
              mon + 6,
              'Andrew Phillips',
              200,
              { name: 'In Progress', type: 'started' },
              'Run coupled thermal-structural FEA across transient operating envelope.',
            ),
            issue(
              202,
              'Valve needle bench test',
              2,
              mon + 7,
              mon + 14,
              'Nate Jones',
              200,
              { name: 'Todo', type: 'unstarted' },
              'Flow loop bench verification and leak rate checks.',
            ),
            issue(
              210,
              'Commissioning readiness review',
              2,
              mon + 15,
              mon + 24,
              'Nate Jones',
              null,
              { name: 'Todo', type: 'unstarted' },
              'Prepare test procedures and safety interlock checklist.',
              'ms-2',
            ),
            issue(
              220,
              'Vendor seal drawing update',
              1,
              mon - 6,
              mon - 1,
              'Andrew Phillips',
              null,
              { name: 'In Progress', type: 'started' },
              'Overdue drawing sign-off for vendor tooling.',
            ),
            issue(
              230,
              'Unscheduled spare parts kit',
              4,
              null,
              null,
              null,
              null,
              { name: 'Backlog', type: 'backlog' },
              'Compile spare seal and O-ring kit BOM.',
            ),
          ],
          doneIssues: [
            issue(
              199,
              'Finalize CAD baseline',
              2,
              mon - 10,
              mon - 3,
              'Andrew Phillips',
              null,
              { name: 'Done', type: 'completed' },
              'Baseline CAD released to manufacturing.',
              null,
              '2026-01-05T12:00:00Z',
            ),
          ],
        }),
      relations: () => ({
        issues: {
          nodes: [
            relation(199, [201], [], []),
            relation(200, [], [], [201, 202]),
            relation(201, [202], [199], []),
            relation(202, [210], [201], []),
            relation(210, [], [202], []),
            relation(220, [], [], []),
            relation(230, [], [], []),
          ],
        },
      }),
      workflowStates: () => ({
        workflowStates: {
          nodes: [
            { id: 'st-0', name: 'Backlog', type: 'backlog', position: 0 },
            { id: 'st-1', name: 'Todo', type: 'unstarted', position: 1 },
            { id: 'st-2', name: 'In Progress', type: 'started', position: 2 },
            { id: 'st-3', name: 'Done', type: 'completed', position: 3 },
          ],
        },
      }),
    },
  });
}

async function waitForGanttReady(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/app`);
  await page.locator('[data-task-bar="ENG-200"]').waitFor({ state: 'visible', timeout: 15_000 });
  // Expand ENG-200 so subtask rows and dependency arrows appear
  const expandBtn = page.locator(
    'tr[data-task-id="ENG-200"] button[aria-label*="sub-issue"], tr[data-task-id="ENG-200"] button[aria-expanded]',
  );
  if ((await expandBtn.count()) > 0) {
    const expanded = await expandBtn.first().getAttribute('aria-expanded');
    if (expanded === 'false') {
      await expandBtn.first().click();
      await page.locator('[data-task-bar="ENG-201"]').waitFor({ state: 'visible' });
    }
  }
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(150);
}

async function main(): Promise<void> {
  if (
    !existsSync(resolve(process.cwd(), 'dist/index.html')) ||
    !existsSync(resolve(process.cwd(), 'server-dist/index.js'))
  ) {
    throw new Error('Missing build artifacts. Run `npm run build && npm run build:server` before `npm run shots`.');
  }

  mkdirSync(OUT_DIR, { recursive: true });

  const externalBaseUrl = process.env['BASE_URL'];
  const started = externalBaseUrl ? null : await startServer();
  const baseUrl = externalBaseUrl ?? started?.baseUrl ?? '';

  const cdpPort = process.env['CDP_PORT'];
  const browser = await chromium.launch({
    ...(HAS_SYSTEM_CHROME ? { channel: 'chrome' } : {}),
    ...(cdpPort ? { args: [`--remote-debugging-port=${cdpPort}`] } : {}),
  });

  const saved: string[] = [];

  try {
    for (const theme of THEMES) {
      for (const vp of VIEWPORTS) {
        const prefix = `${vp.label}-${theme}`;
        const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
        const page = await context.newPage();

        const snap = async (surface: string) => {
          const filename = `${surface}-${prefix}.png`;
          await page.screenshot({ path: resolve(OUT_DIR, filename) });
          saved.push(filename);
        };

        try {
          // 1. Main Gantt view
          await setupRichWorkspace(page, theme, true);
          await waitForGanttReady(page, baseUrl);
          await snap('gantt');

          // 2. DetailPanel
          await page.locator('[data-task-bar="ENG-201"]').click();
          await page.getByText('Run coupled thermal-structural FEA').waitFor({ state: 'visible' });
          await page.waitForTimeout(350);
          await snap('detail-panel');
          await page.keyboard.press('Escape');
          await page.getByText('Run coupled thermal-structural FEA').waitFor({ state: 'hidden' });

          // 3. MilestonePanel
          await page.locator('[data-milestone-diamond="ms-1"]').click();
          await page
            .getByText('Freeze actuator geometry and complete bench qualification.')
            .waitFor({ state: 'visible' });
          await page.waitForTimeout(350);
          await snap('milestone-panel');
          await page.keyboard.press('Escape');
          await page
            .getByText('Freeze actuator geometry and complete bench qualification.')
            .waitFor({ state: 'hidden' });

          // 4. ColumnPicker
          await page.getByRole('button', { name: 'Choose columns' }).click();
          await page.getByRole('group', { name: 'Columns' }).waitFor({ state: 'visible' });
          await page.waitForTimeout(100);
          await snap('column-picker');
          await page.keyboard.press('Escape');
          await page.getByRole('group', { name: 'Columns' }).waitFor({ state: 'hidden' });

          // 5. DaysOffDialog
          await openDaysOffDialog(page);
          await page.getByRole('dialog', { name: 'Days Off' }).waitFor({ state: 'visible' });
          await page.waitForTimeout(150);
          await snap('days-off-dialog');
          await page.keyboard.press('Escape');
          await page.getByRole('dialog', { name: 'Days Off' }).waitFor({ state: 'hidden' });

          // 6. NotFound
          await page.goto(`${baseUrl}/non-existent-route`);
          await page.getByRole('heading', { name: 'Page not found' }).waitFor({ state: 'visible' });
          await page.waitForTimeout(100);
          await snap('not-found');
        } finally {
          await context.close();
        }

        // 7. Onboarding (fresh context with onboardingDone: false)
        const onboardingCtx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
        const onboardingPage = await onboardingCtx.newPage();
        try {
          await setupRichWorkspace(onboardingPage, theme, false);
          await onboardingPage.goto(`${baseUrl}/app`);
          await onboardingPage.getByRole('heading', { name: /Welcome to GanttSmart/ }).waitFor({ state: 'visible' });
          await onboardingPage.waitForTimeout(150);
          await onboardingPage.screenshot({ path: resolve(OUT_DIR, `onboarding-${prefix}.png`) });
          saved.push(`onboarding-${prefix}.png`);
        } finally {
          await onboardingCtx.close();
        }
      }
    }
  } finally {
    await browser.close();
    if (started) {
      started.proc.kill('SIGTERM');
    }
  }

  console.warn(`Captured ${saved.length} screenshots in ${OUT_DIR}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
