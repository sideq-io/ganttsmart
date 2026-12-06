import { expect, test } from '@playwright/test';
import {
  blockFonts,
  createScheduleMock,
  isoOffsetDays,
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

  test('hops a dependency arrow over an unrelated arrow it crosses', async ({ page }) => {
    const errors = trackErrors(page);

    await page.addInitScript(() => {
      localStorage.setItem('gantt_onboarding_done', '1');
      localStorage.setItem('gantt_theme', 'dark');
      localStorage.setItem('linear_selected_project', 'proj-1');
    });

    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ email: 'dev@bluecore.energy', linearConnected: true }),
      });
    });

    const issue = (n: number, start: number, due: number) => ({
      id: `uuid-hop-${n}`,
      identifier: `HOP-${n}`,
      title: `Hop task ${n}`,
      description: `${startTagOffsetDays(start)}\nDetails`,
      dueDate: isoOffsetDays(due),
      url: `https://linear.app/bluecoreenergy/issue/HOP-${n}`,
      priority: 3,
      state: { name: 'Todo', type: 'unstarted' },
      createdAt: '2026-01-01T00:00:00Z',
      completedAt: null,
      assignee: { name: 'Andrew Phillips' },
      team: { id: 'team-1' },
      projectMilestone: null,
    });

    await page.route('**/api/linear/graphql', async (route) => {
      const payload = route.request().postDataJSON() as {
        query?: string;
        variables?: Record<string, unknown>;
      } | null;
      if (await defaultScheduleMock.handle(route, payload)) return;
      const query = payload?.query ?? '';
      const respond = (data: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

      if (query.includes('projects(')) {
        await respond({ projects: { nodes: [{ id: 'proj-1', name: 'Hop Roadmap' }] } });
        return;
      }

      if (query.includes('project(id:')) {
        await respond({
          project: {
            name: 'Hop Roadmap',
            startDate: isoOffsetDays(-14),
            targetDate: isoOffsetDays(30),
            projectMilestones: { nodes: [] },
            issues: { nodes: [issue(1, -8, 8), issue(2, -8, 2), issue(3, 12, 16), issue(4, 12, 16)] },
            doneIssues: { nodes: [] },
          },
        });
        return;
      }

      if (query.includes('relations')) {
        // HOP-1 -> HOP-4 drops down a column that HOP-2 -> HOP-3's final approach runs straight across
        await respond({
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
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await respond({
          workflowStates: {
            nodes: [
              { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
              { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
            ],
          },
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
    });

    await page.goto('/app');

    const exportTarget = page.locator('#gantt-export-target');
    const rows = exportTarget.locator('tbody tr[data-task-id]');
    await expect(rows).toHaveCount(4);
    const ids = await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-task-id')));
    // Rows sort by due date, so the earlier-ending HOP-2 sits above HOP-1
    expect(ids).toEqual(['HOP-2', 'HOP-1', 'HOP-3', 'HOP-4']);

    const crossed = exportTarget.locator('svg path[data-arrow-source="HOP-1"][data-arrow-target="HOP-4"]');
    const crossing = exportTarget.locator('svg path[data-arrow-source="HOP-2"][data-arrow-target="HOP-3"]');
    await expect(crossed).toHaveCount(1);
    await expect(crossing).toHaveCount(1);

    // The dropping arrow bulges to the right over the line it crosses; the line itself stays flat
    await expect(crossed).toHaveAttribute('d', / A 4 4 0 0 1 [-\d.]+ [-\d.]+/);
    await expect(crossing).not.toHaveAttribute('d', /A /);

    // The hop is centred on the crossed line's row, and the click target follows the same path
    const crossedD = (await crossed.getAttribute('d'))!;
    const crossingD = (await crossing.getAttribute('d'))!;
    const hopY = Number(crossedD.match(/A 4 4 0 0 1 [-\d.]+ ([-\d.]+)/)![1]) - 4;
    const crossingY = Number(crossingD.match(/([-\d.]+) H [-\d.]+$/)![1]);
    expect(hopY).toBeCloseTo(crossingY, 0);
    await expect(exportTarget.locator('svg path[data-arrow-hit-target="HOP-1->HOP-4"]')).toHaveAttribute('d', crossedD);

    expect(errors).toEqual([]);
  });

  test('renders cross-project dependency ghost rows inline, flags violations, supports reordering, write mode, and project jump', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const stateUpdates: Array<{ id: string; stateId: string }> = [];

    await page.addInitScript(() => {
      localStorage.setItem('gantt_onboarding_done', '1');
      localStorage.setItem('gantt_theme', 'dark');
      localStorage.setItem('linear_selected_project', 'proj-1');
    });

    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ email: 'dev@bluecore.energy', linearConnected: true }),
      });
    });

    await page.route('**/api/linear/graphql', async (route) => {
      const payload = route.request().postDataJSON() as {
        query?: string;
        variables?: { id?: string; stateId?: string; teamId?: string };
      } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;

      if (query.includes('ExternalProjectMilestones')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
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
            },
          }),
        });
        return;
      }

      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              projects: {
                nodes: [
                  { id: 'proj-1', name: 'Commissioning' },
                  { id: 'proj-2', name: 'Controls' },
                ],
              },
            },
          }),
        });
        return;
      }

      if (query.includes('externalLinks')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } } },
          }),
        });
        return;
      }

      if (query.includes('project(id:')) {
        const pid = payload?.variables?.id;
        if (pid === 'proj-2') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                project: {
                  name: 'Controls',
                  startDate: isoOffsetDays(-5),
                  targetDate: isoOffsetDays(20),
                  projectMilestones: { nodes: [] },
                  issues: {
                    nodes: [
                      {
                        id: 'uuid-ctrl-42',
                        identifier: 'CTRL-42',
                        title: 'Wire PLC cabinet',
                        description: `${startTagOffsetDays(-3)}\nPLC cabinet wiring`,
                        dueDate: isoOffsetDays(6),
                        url: 'https://linear.app/bluecoreenergy/issue/CTRL-42',
                        priority: 1,
                        state: { name: 'In Progress', type: 'started' },
                        createdAt: '2026-01-01T00:00:00Z',
                        completedAt: null,
                        assignee: { name: 'Carol Vance' },
                        team: { id: 'team-ctrl' },
                        projectMilestone: null,
                      },
                    ],
                  },
                  doneIssues: { nodes: [] },
                },
              },
            }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Commissioning',
                startDate: isoOffsetDays(-5),
                targetDate: isoOffsetDays(20),
                projectMilestones: { nodes: [] },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-comm-1',
                      identifier: 'COMM-101',
                      title: 'Run commissioning loop check',
                      description: `${startTagOffsetDays(2)}\nLoop check details`,
                      dueDate: isoOffsetDays(10),
                      url: 'https://linear.app/bluecoreenergy/issue/COMM-101',
                      priority: 2,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-comm' },
                      projectMilestone: null,
                    },
                  ],
                },
                doneIssues: { nodes: [] },
              },
            },
          }),
        });
        return;
      }

      if (query.includes('relations')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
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
            },
          }),
        });
        return;
      }

      if (query.includes('workflowStates')) {
        const teamId = payload?.variables?.teamId;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              workflowStates: {
                nodes:
                  teamId === 'team-ctrl'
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
            },
          }),
        });
        return;
      }

      if (query.includes('issueUpdate')) {
        stateUpdates.push({
          id: String(payload?.variables?.id ?? ''),
          stateId: String(payload?.variables?.stateId ?? ''),
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { issueUpdate: { success: true } } }),
        });
        return;
      }

      if (query.includes('viewer')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { viewer: { id: 'usr-1', name: 'Demo User' } } }),
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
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

    // StatsRow count stays scoped to current project's local tasks (1 Active)
    await expect(
      page
        .locator('div')
        .filter({ hasText: /^1Active$/ })
        .first(),
    ).toBeVisible();

    // Cross-project SVG arrow connects CTRL-42 -> COMM-101 (flagged as violated because COMM-101 starts +2d <= CTRL-42 due +6d)
    const crossArrow = page.locator('svg path[data-arrow-source="CTRL-42"][data-arrow-target="COMM-101"]');
    await expect(crossArrow).toHaveCount(1);
    await expect(crossArrow).toHaveAttribute('data-cross-project', 'true');
    // Violated cross-project arrows keep their own color and marker, and route with rounded elbows
    await expect(crossArrow).toHaveAttribute('stroke', '#f97316');
    await expect(crossArrow).toHaveAttribute('marker-end', 'url(#dep-arrow-warn)');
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
    await page.locator('[data-task-title="CTRL-42"]').dblclick();
    await expect(page.locator('input[data-inline-edit="title"]')).toHaveCount(0);
    // A local row in the same table stays editable
    await expect(page.locator('[data-status-cell="COMM-101"]')).toBeVisible();

    // 3. Reordering cannot cross project group boundaries (Alt+ArrowUp on CTRL-42 stops at Controls header)
    await rows.nth(1).focus();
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
    await page.mouse.move(ctrlBarBox!.x + ctrlBarBox!.width / 2, ctrlBarBox!.y + ctrlBarBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(ctrlBarBox!.x + ctrlBarBox!.width / 2 + 12, ctrlBarBox!.y - 30);
    await page.mouse.up();
    await page.getByRole('button', { name: 'Editing external' }).click();
    await expect(page.getByRole('button', { name: 'Edit external' })).toBeVisible();
    await ctrlBar.click();
    await expect(page.getByText('PLC cabinet wiring')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('PLC cabinet wiring')).toHaveCount(0);

    // 5. Cross-project toggle hides external rows and restores single-project flat table + top Milestones row
    const crossProjectToggle = page.getByRole('button', { name: /Cross-project/ });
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
    const order = () => rows.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.taskId));
    await expect.poll(order).toEqual(['ENG-220', 'ENG-200', 'ENG-201', 'ENG-203', 'ENG-202', 'ENG-210']);
    await expect(page.locator('tr[data-task-id="ENG-200"]')).toHaveAttribute('data-task-depth', '0');
    await expect(page.locator('tr[data-task-id="ENG-201"]')).toHaveAttribute('data-task-depth', '1');
    await expect(page.locator('tr[data-task-id="ENG-203"]')).toHaveAttribute('data-task-depth', '2');
    await expect(page.locator('tr[data-task-id="ENG-202"]')).toHaveAttribute('data-task-depth', '1');
    await expect(page.locator('tr[data-task-id="ENG-210"]')).toHaveAttribute('data-task-depth', '0');

    // Each level is indented further to the right in the task column
    // Measured on the tree gutter, the first thing rendered inside the indented container
    const idX = async (id: string) =>
      (await page
        .locator(`tr[data-task-id="${id}"] td[data-column-key="task"] [data-task-indent] > :first-child`)
        .boundingBox())!.x;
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

    await expect(page.locator('[data-collapse-toggle]')).toHaveCount(2);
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
    await page.locator('[data-collapse-toggle="ENG-200"]').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('tr[data-task-id="ENG-201"]')).toBeVisible();
    await expect(page.getByText('Valve program details')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('collapses and expands the summary row, and keeps the choice across reloads', async ({ page }) => {
    const errors = trackErrors(page);
    await mockSubtaskProject(page);
    await page.goto('/app');

    const hide = page.getByRole('button', { name: 'Hide summary' });
    const show = page.getByRole('button', { name: 'Show summary' });
    const bar = page.locator('[data-task-bar="ENG-200"]');
    await expect(hide).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('Total Span', { exact: true })).toBeVisible();
    const hideBox = (await hide.boundingBox())!;
    expect(hideBox.x).toBeLessThan(40);
    const expandedY = (await bar.boundingBox())!.y;

    await hide.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Total Span', { exact: true })).toHaveCount(0);
    await expect(show).toBeVisible();
    await expect(show).toHaveAttribute('aria-expanded', 'false');
    // Focus follows the toggle to the button that replaced it
    await expect(show).toBeFocused();
    expect((await bar.boundingBox())!.y).toBeLessThan(expandedY);
    expect(await page.evaluate(() => localStorage.getItem('gantt_summary_collapsed'))).toBe('1');

    await page.reload();
    await expect(page.locator('[data-task-bar="ENG-200"]')).toBeVisible();
    await expect(show).toBeVisible();
    await expect(page.getByText('Total Span', { exact: true })).toHaveCount(0);

    // After a reload nothing is focused, so start the keyboard flow from the control
    await show.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Total Span', { exact: true })).toBeVisible();
    await expect(hide).toHaveAttribute('aria-expanded', 'true');
    await expect(hide).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem('gantt_summary_collapsed'))).toBe('0');

    // Focus is already on the new control, so Enter again toggles back with no refocus
    await page.keyboard.press('Enter');
    await expect(show).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem('gantt_summary_collapsed'))).toBe('1');

    await show.click();
    await expect(page.getByText('Total Span', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Total Span', { exact: true })).toBeVisible();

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

    // The rolled-up arrow leaves the parent bar's right edge and enters the target bar's left edge
    const chartBox = (await page.getByTestId('gantt-chart-body').boundingBox())!;
    const parentBox = (await page.locator('[data-task-bar="ENG-200"]').boundingBox())!;
    const targetBox = (await page.locator('[data-task-bar="ENG-210"]').boundingBox())!;
    // Paths are `M x y` then H/V segments, so the last two numbers are the final vertical and the target x
    const coords = (await arrow('ENG-200', 'ENG-210').getAttribute('d'))!.match(/-?[\d.]+/g)!.map(Number);
    const [startX, startY] = coords;
    const endX = coords[coords.length - 1];
    const endY = coords.length > 3 ? coords[coords.length - 2] : startY;
    expect(startX).toBeCloseTo(parentBox.x + parentBox.width - chartBox.x, 0);
    expect(startY).toBeCloseTo(parentBox.y + parentBox.height / 2 - chartBox.y, 0);
    expect(endX).toBeCloseTo(targetBox.x - chartBox.x, 0);
    expect(endY).toBeCloseTo(targetBox.y + targetBox.height / 2 - chartBox.y, 0);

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
    const order = () => rows.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.taskId));
    await expect.poll(order).toEqual(['ENG-220', 'ENG-200', 'ENG-201', 'ENG-203', 'ENG-202', 'ENG-210']);

    // A parent moves as a block with its whole subtree, stepping over its own sub-issues
    await page.locator('tr[data-task-id="ENG-200"]').focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(order).toEqual(['ENG-220', 'ENG-210', 'ENG-200', 'ENG-201', 'ENG-203', 'ENG-202']);

    // A sub-issue swaps with its sibling and takes its own sub-issues along
    await page.locator('tr[data-task-id="ENG-201"]').focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(order).toEqual(['ENG-220', 'ENG-210', 'ENG-200', 'ENG-202', 'ENG-201', 'ENG-203']);

    // A sub-issue can't leave its parent: nothing moves and a toast explains why
    await page.locator('tr[data-task-id="ENG-202"]').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(page.getByText('Sub-issues can only be reordered within their parent')).toBeVisible();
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

    await page.addInitScript(() => {
      localStorage.setItem('gantt_onboarding_done', '1');
      localStorage.setItem('gantt_theme', 'dark');
      localStorage.setItem('linear_selected_project', 'proj-1');
    });

    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ email: 'dev@bluecore.energy', linearConnected: true }),
      });
    });

    const dotIssue = (
      n: number,
      start: number,
      due: number,
      state: { name: string; type: string } = { name: 'Todo', type: 'unstarted' },
      completedAt: string | null = null,
    ) => ({
      id: `uuid-dot-${n}`,
      identifier: `DOT-${n}`,
      title: `Dot task ${n}`,
      description: `${startTagOffsetDays(start)}\nDetails`,
      dueDate: isoOffsetDays(due),
      url: `https://linear.app/bluecoreenergy/issue/DOT-${n}`,
      priority: 3,
      state,
      createdAt: '2026-01-01T00:00:00Z',
      completedAt,
      assignee: { name: 'Andrew Phillips' },
      team: { id: 'team-1' },
      projectMilestone: null,
    });

    await page.route('**/api/linear/graphql', async (route) => {
      const payload = route.request().postDataJSON() as {
        query?: string;
        variables?: { issueId?: string; relatedIssueId?: string };
      } | null;
      if (await defaultScheduleMock.handle(route, payload)) return;
      const query = payload?.query ?? '';
      const respond = (data: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

      if (query.includes('projects(')) {
        await respond({ projects: { nodes: [{ id: 'proj-1', name: 'Dot Roadmap' }] } });
        return;
      }

      if (query.includes('externalLinks')) {
        await respond({
          project: { url: 'https://linear.app/bluecoreenergy/project/dot-roadmap', externalLinks: { nodes: [] } },
        });
        return;
      }

      if (query.includes('project(id:')) {
        await respond({
          project: {
            name: 'Dot Roadmap',
            startDate: isoOffsetDays(-14),
            targetDate: isoOffsetDays(30),
            projectMilestones: { nodes: [] },
            issues: { nodes: [dotIssue(1, -6, 0), dotIssue(2, 2, 8), dotIssue(3, 4, 4)] },
            doneIssues: {
              nodes: [dotIssue(4, -4, -1, { name: 'Done', type: 'completed' }, '2026-01-05T00:00:00Z')],
            },
          },
        });
        return;
      }

      if (query.includes('relations')) {
        await respond({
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
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await respond({
          workflowStates: {
            nodes: [
              { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
              { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
            ],
          },
        });
        return;
      }

      if (query.includes('issueRelationCreate')) {
        relationCreates.push({
          issueId: String(payload?.variables?.issueId ?? ''),
          relatedIssueId: String(payload?.variables?.relatedIssueId ?? ''),
        });
        await respond({ issueRelationCreate: { success: true } });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
    });

    await page.goto('/app');

    await expect(page.locator('tr[data-task-id]')).toHaveCount(4);

    // Done tasks render no connection dots; active tasks render both left and right dots
    await expect(page.locator('[data-task-id="DOT-4"] [data-connect-dot]')).toHaveCount(0);
    await expect(page.locator('[data-task-id="DOT-1"] [data-connect-dot="blockedBy"]')).toHaveCount(1);
    await expect(page.locator('[data-task-id="DOT-1"] [data-connect-dot="blocks"]')).toHaveCount(1);

    // Existing dependencies keep the relevant dot partially visible at rest (opacity-55)
    await expect(page.locator('[data-task-id="DOT-1"] [data-connect-dot="blocks"]')).toHaveClass(/opacity-55/);
    await expect(page.locator('[data-task-id="DOT-2"] [data-connect-dot="blockedBy"]')).toHaveClass(/opacity-55/);

    const dragDotToBar = async (dotSelector: string, barSelector: string) => {
      const dotBox = (await page.locator(dotSelector).boundingBox())!;
      const barBox = (await page.locator(barSelector).boundingBox())!;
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
    const dot3LabelBox = (await dot3Label.boundingBox())!;
    const dot3CircleBox = (await dot3Circle.boundingBox())!;
    expect(dot3LabelBox.x).toBeGreaterThanOrEqual(dot3CircleBox.x + dot3CircleBox.width);

    // Dragging from DOT-2's right dot over DOT-1 and pressing Escape cancels cleanly without creating a relation
    const dot2BlocksBox = (await page.locator('[data-task-id="DOT-2"] [data-connect-dot="blocks"]').boundingBox())!;
    const dot1BarBox = (await page.locator('[data-task-bar="DOT-1"]').boundingBox())!;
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

    await page.addInitScript(() => {
      localStorage.setItem('gantt_onboarding_done', '1');
      localStorage.setItem('gantt_theme', 'dark');
      localStorage.setItem('linear_selected_project', 'proj-1');
    });

    await page.route('**/api/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ email: 'dev@bluecore.energy', linearConnected: true }),
      });
    });

    await page.route('**/api/linear/graphql', async (route) => {
      const payload = route.request().postDataJSON() as {
        query?: string;
        variables?: { id?: string; issueId?: string; relatedIssueId?: string };
      } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;
      const respond = (data: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

      if (query.includes('ExternalProjectMilestones')) {
        await respond({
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
        });
        return;
      }

      if (query.includes('projects(')) {
        await respond({
          projects: {
            nodes: [
              { id: 'proj-1', name: 'Commissioning' },
              { id: 'proj-2', name: 'Controls' },
            ],
          },
        });
        return;
      }

      if (query.includes('externalLinks')) {
        await respond({
          project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
        });
        return;
      }

      if (query.includes('project(id:')) {
        const pid = payload?.variables?.id;
        if (pid === 'proj-2') {
          await respond({
            project: {
              name: 'Controls',
              startDate: isoOffsetDays(-5),
              targetDate: isoOffsetDays(20),
              projectMilestones: { nodes: [] },
              issues: {
                nodes: [
                  {
                    id: 'uuid-ctrl-42',
                    identifier: 'CTRL-42',
                    title: 'Wire PLC cabinet',
                    description: `${startTagOffsetDays(-3)}\nPLC cabinet wiring`,
                    dueDate: isoOffsetDays(6),
                    url: 'https://linear.app/bluecoreenergy/issue/CTRL-42',
                    priority: 1,
                    state: { name: 'In Progress', type: 'started' },
                    createdAt: '2026-01-01T00:00:00Z',
                    completedAt: null,
                    assignee: { name: 'Carol Vance' },
                    team: { id: 'team-ctrl' },
                    projectMilestone: null,
                  },
                ],
              },
              doneIssues: { nodes: [] },
            },
          });
          return;
        }

        await respond({
          project: {
            name: 'Commissioning',
            startDate: isoOffsetDays(-5),
            targetDate: isoOffsetDays(20),
            projectMilestones: { nodes: [] },
            issues: {
              nodes: [
                {
                  id: 'uuid-comm-1',
                  identifier: 'COMM-1',
                  title: 'Run commissioning loop check',
                  description: `${startTagOffsetDays(2)}\nLoop check details`,
                  dueDate: isoOffsetDays(10),
                  url: 'https://linear.app/bluecoreenergy/issue/COMM-1',
                  priority: 2,
                  state: { name: 'Todo', type: 'unstarted' },
                  createdAt: '2026-01-01T00:00:00Z',
                  completedAt: null,
                  assignee: { name: 'Andrew Phillips' },
                  team: { id: 'team-comm' },
                  projectMilestone: null,
                },
              ],
            },
            doneIssues: { nodes: [] },
          },
        });
        return;
      }

      if (query.includes('relations')) {
        await respond({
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
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await respond({
          workflowStates: {
            nodes: [
              { id: 'comm-todo', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'comm-done', name: 'Done', type: 'completed', position: 1 },
            ],
          },
        });
        return;
      }

      if (query.includes('issueRelationCreate')) {
        relationCreates.push({
          issueId: String(payload?.variables?.issueId ?? ''),
          relatedIssueId: String(payload?.variables?.relatedIssueId ?? ''),
        });
        await respond({ issueRelationCreate: { success: true } });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
    });

    await page.goto('/app');

    const summaryBar = page.locator('[data-project-summary-bar="proj-2"]');
    await expect(summaryBar).toBeVisible();

    const commDot = page.locator('[data-task-id="COMM-1"] [data-connect-dot="blocks"]');
    const dotBox = (await commDot.boundingBox())!;
    const summaryBox = (await summaryBar.boundingBox())!;

    await page.mouse.move(dotBox.x + dotBox.width / 2, dotBox.y + dotBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(summaryBox.x + summaryBox.width / 2, summaryBox.y + summaryBox.height / 2, { steps: 5 });
    await expect(summaryBar).not.toHaveClass(/ring-2/);
    await page.mouse.up();

    expect(relationCreates).toEqual([]);
    await expect(summaryBar).not.toHaveClass(/ring-2/);

    expect(errors).toEqual([]);
  });
});
