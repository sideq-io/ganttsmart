import { expect, test } from '@playwright/test';
import { blockFonts, createScheduleMock, isoOffsetDays, startTagOffsetDays, trackErrors } from './helpers/index.js';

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
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (query.includes('viewer')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              viewer: { id: 'usr-1', name: 'Andrew Phillips' },
            },
          }),
        });
        return;
      }
      if (await defaultScheduleMock.handle(route, payload)) return;

      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } },
          }),
        });
        return;
      }

      if (query.includes('project(id:')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Demo Project',
                startDate: isoOffsetDays(-10),
                targetDate: isoOffsetDays(20),
                projectMilestones: {
                  nodes: [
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
                },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-1',
                      identifier: 'ENG-101',
                      title: 'Design valve manifold',
                      description: `${startTagOffsetDays(-2)}\nManifold details`,
                      dueDate: isoOffsetDays(5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
                      projectMilestone: { id: 'ms-1' },
                    },
                    {
                      id: 'uuid-2',
                      identifier: 'ENG-102',
                      title: 'Pressure test rig',
                      description: `${startTagOffsetDays(1)}\nTest details`,
                      dueDate: isoOffsetDays(9),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-102',
                      priority: 3,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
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
            },
          }),
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              workflowStates: {
                nodes: [
                  { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
                  { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
                  { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
                ],
              },
            },
          }),
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
    });

    await page.goto('/app');

    // Gantt chart renders both tasks and project header
    await expect(page.getByText('Demo Project').first()).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();

    // Account avatar matches the assignee avatar for the signed-in user
    const accountButton = page.getByTitle('Account');
    const accountAvatar = accountButton.locator('div');
    const tableAvatar = page.locator('[data-assignee-cell="ENG-101"] > div').first();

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

    // Search lives in the Issue column header and filters task bars
    const taskHeader = page.locator('th[data-column-key="task"]');
    const search = taskHeader.getByRole('searchbox', { name: 'Search tasks…' });
    await expect(page.getByTestId('filter-bar').locator('input')).toHaveCount(0);
    await search.fill('manifold');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toHaveCount(0);
    await taskHeader.getByRole('button', { name: 'Clear search' }).click();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();

    // Pressing Escape inside the header search input clears and blurs it
    await search.fill('rig');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toHaveCount(0);
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(search).not.toBeFocused();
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
    expect(lightColours.priority).toBe('rgb(234, 88, 12)'); // --color-high, light theme
    expect(lightColours.bar).not.toBe(darkColours.bar);

    expect(errors).toEqual([]);
  });

  test('ignores duplicate and canceled issues across schedule, unscheduled list, stats, filters, and dependencies', async ({
    page,
  }) => {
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

    await page.route('**/api/linear/graphql', async (route) => {
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;

      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } },
          }),
        });
        return;
      }

      if (query.includes('project(id:')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Demo Project',
                startDate: isoOffsetDays(-10),
                targetDate: null,
                projectMilestones: { nodes: [] },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-1',
                      identifier: 'ENG-101',
                      title: 'Design valve manifold',
                      description: `${startTagOffsetDays(-2)}\nManifold details`,
                      dueDate: isoOffsetDays(5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      canceledAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-2',
                      identifier: 'ENG-102',
                      title: 'Pressure test rig',
                      description: `${startTagOffsetDays(1)}\nTest details`,
                      dueDate: isoOffsetDays(9),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-102',
                      priority: 3,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      canceledAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-3',
                      identifier: 'ENG-103',
                      title: 'Duplicate valve manifold',
                      description: 'Should be hidden',
                      dueDate: isoOffsetDays(6),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-103',
                      priority: 2,
                      state: { name: 'Duplicate', type: 'duplicate' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      canceledAt: '2026-01-02T00:00:00Z',
                      assignee: { name: 'Ghost User' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-4',
                      identifier: 'ENG-104',
                      title: 'Canceled rig build',
                      description: 'Should also be hidden',
                      dueDate: isoOffsetDays(7),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-104',
                      priority: 3,
                      state: { name: 'Rejected', type: 'canceled' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      canceledAt: '2026-01-03T00:00:00Z',
                      assignee: { name: 'Ghost User' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-5',
                      identifier: 'ENG-105',
                      title: 'Unscheduled duplicate task',
                      description: '',
                      dueDate: null,
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-105',
                      priority: 4,
                      state: { name: 'Duplicate', type: 'backlog' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      canceledAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-6',
                      identifier: 'ENG-106',
                      title: 'Unscheduled active task',
                      description: '',
                      dueDate: null,
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-106',
                      priority: 4,
                      state: { name: 'Backlog', type: 'backlog' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      canceledAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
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
            },
          }),
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              workflowStates: {
                nodes: [
                  { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
                  { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
                  { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
                  { id: 'st-4', name: 'Duplicate', type: 'duplicate', position: 3 },
                ],
              },
            },
          }),
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
    });

    await page.goto('/app');

    // Only active scheduled tasks render on the chart
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-102"]')).toBeVisible();
    await expect(page.locator('[data-task-bar="ENG-103"]')).toHaveCount(0);
    await expect(page.locator('[data-task-bar="ENG-104"]')).toHaveCount(0);
    await expect(page.getByText('Duplicate valve manifold')).toHaveCount(0);
    await expect(page.getByText('Canceled rig build')).toHaveCount(0);

    // Unscheduled section only includes the active unscheduled issue, not the duplicate one
    await expect(page.getByText('Unscheduled active task')).toBeVisible();
    await expect(page.getByText('Unscheduled duplicate task')).toHaveCount(0);

    // The section sits above the schedule table, keeps its count badge, and still collapses in place
    const unscheduledSection = page.getByTestId('unscheduled-section');
    await expect(unscheduledSection).toHaveAttribute('data-export-hide', 'true');
    const unscheduledToggle = unscheduledSection.getByRole('button', { name: /Unscheduled/ });
    await expect(unscheduledSection.getByTestId('unscheduled-count')).toHaveText('1');

    // Small unscheduled lists are unaffected and take natural height well below 240px
    const smallListContainer = page.getByTestId('unscheduled-list-container');
    const smallHeight = await smallListContainer.evaluate((el) => el.clientHeight);
    const smallScrollHeight = await smallListContainer.evaluate((el) => el.scrollHeight);
    expect(smallHeight).toBeLessThan(200);
    expect(smallScrollHeight).toBeLessThanOrEqual(smallHeight + 1);

    const sectionBox = await unscheduledSection.boundingBox();
    const headerBox = await page.locator('thead').boundingBox();
    const firstRowBox = await page.locator('[data-task-bar="ENG-101"]').boundingBox();
    expect(sectionBox).not.toBeNull();
    expect(headerBox).not.toBeNull();
    expect(firstRowBox).not.toBeNull();
    if (!sectionBox || !headerBox || !firstRowBox) return;
    expect(sectionBox.y + sectionBox.height).toBeLessThanOrEqual(headerBox.y + 1);
    expect(headerBox.y).toBeLessThan(firstRowBox.y);
    await unscheduledToggle.click();
    await expect(page.getByText('Unscheduled active task')).toHaveCount(0);
    await expect(unscheduledSection.getByTestId('unscheduled-count')).toHaveText('1');
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
    await unscheduledToggle.click();
    await expect(page.getByText('Unscheduled active task')).toBeVisible();
    await expect(page.getByRole('button', { name: /Unscheduled\s*1\s*issue\s*0\s*milestones/ })).toBeVisible();

    // Escape inside an unscheduled due-date picker does not clear header search
    const taskHeader = page.locator('th[data-column-key="task"]');
    const headerSearch = taskHeader.getByRole('searchbox', { name: 'Search tasks…' });
    await headerSearch.fill('ENG-10');
    const unschedDateTrigger = unscheduledSection.locator('button[aria-label^="Select due date for "]').first();
    await unschedDateTrigger.click();
    await expect(page.getByRole('dialog', { name: /Due date for/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /Due date for/ })).toHaveCount(0);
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

  test('shows only unscheduled items when no scheduled issues exist', async ({ page }) => {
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

    await page.route('**/api/linear/graphql', async (route) => {
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;

      const respond = (data: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

      if (query.includes('projects(')) {
        await respond({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } });
        return;
      }

      if (query.includes('project(id:')) {
        await respond({
          project: {
            name: 'Demo Project',
            startDate: null,
            targetDate: null,
            projectMilestones: { nodes: [] },
            issues: {
              nodes: [
                {
                  id: 'uuid-1',
                  identifier: 'ENG-101',
                  title: 'Unscheduled backlog task',
                  description: '',
                  dueDate: null,
                  url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                  priority: 4,
                  state: { name: 'Backlog', type: 'backlog' },
                  createdAt: '2026-01-01T00:00:00Z',
                  completedAt: null,
                  canceledAt: null,
                  assignee: { name: 'Nate Jones' },
                  team: { id: 'team-1' },
                  projectMilestone: null,
                },
                {
                  id: 'uuid-2',
                  identifier: 'ENG-102',
                  title: 'Unscheduled todo task',
                  description: '',
                  dueDate: null,
                  url: 'https://linear.app/bluecoreenergy/issue/ENG-102',
                  priority: 4,
                  state: { name: 'Todo', type: 'unstarted' },
                  createdAt: '2026-01-01T00:00:00Z',
                  completedAt: null,
                  canceledAt: null,
                  assignee: { name: 'Nate Jones' },
                  team: { id: 'team-1' },
                  projectMilestone: null,
                },
                {
                  id: 'uuid-3',
                  identifier: 'ENG-103',
                  title: 'Unscheduled duplicate task',
                  description: '',
                  dueDate: null,
                  url: 'https://linear.app/bluecoreenergy/issue/ENG-103',
                  priority: 4,
                  state: { name: 'Duplicate', type: 'backlog' },
                  createdAt: '2026-01-01T00:00:00Z',
                  completedAt: null,
                  canceledAt: null,
                  assignee: { name: 'Nate Jones' },
                  team: { id: 'team-1' },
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
              { id: 'uuid-1', identifier: 'ENG-101', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-2', identifier: 'ENG-102', relations: { nodes: [] }, children: { nodes: [] } },
              { id: 'uuid-3', identifier: 'ENG-103', relations: { nodes: [] }, children: { nodes: [] } },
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
              { id: 'st-4', name: 'Duplicate', type: 'duplicate', position: 1 },
            ],
          },
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
    });

    await page.goto('/app');

    await expect(page.getByText('No issues with dates yet')).toBeVisible();
    await expect(page.getByText('2 issues need a due date', { exact: false })).toBeVisible();

    // Verify unscheduled issues are rendered in the expanded list with Schedule buttons
    await expect(page.getByText('Unscheduled backlog task')).toBeVisible();
    await expect(page.getByText('Unscheduled todo task')).toBeVisible();
    await expect(page.getByText('ENG-101')).toBeVisible();
    await expect(page.getByText('ENG-102')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Schedule' })).toHaveCount(2);

    // Schedule table and export target are omitted when no tasks are scheduled
    await expect(page.locator('#gantt-export-target')).toHaveCount(0);
    await expect(page.locator('thead')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('keeps schedule table header visible in initial viewport when project has 20+ unscheduled issues', async ({
    page,
  }) => {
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

    const scheduledIssue = {
      id: 'uuid-sched-1',
      identifier: 'ENG-101',
      title: 'Design valve manifold',
      description: `${startTagOffsetDays(-2)}\nManifold details`,
      dueDate: isoOffsetDays(5),
      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
      priority: 2,
      state: { name: 'In Progress', type: 'started' },
      createdAt: '2026-01-01T00:00:00Z',
      completedAt: null,
      canceledAt: null,
      assignee: { name: 'Andrew Phillips' },
      team: { id: 'team-1' },
      projectMilestone: null,
    };

    const unscheduledIssues = Array.from({ length: 25 }, (_, idx) => {
      const num = idx + 1;
      const idStr = `ENG-2${String(num).padStart(2, '0')}`;
      return {
        id: `uuid-unscheduled-${String(num)}`,
        identifier: idStr,
        title: `Unscheduled backlog item ${String(num)}`,
        description: '',
        dueDate: null,
        url: `https://linear.app/bluecoreenergy/issue/${idStr}`,
        priority: 4,
        state: { name: 'Backlog', type: 'backlog' },
        createdAt: '2026-01-01T00:00:00Z',
        completedAt: null,
        canceledAt: null,
        assignee: { name: 'Nate Jones' },
        team: { id: 'team-1' },
        projectMilestone: null,
      };
    });

    const allIssues = [scheduledIssue, ...unscheduledIssues];

    await page.route('**/api/linear/graphql', async (route) => {
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;

      const respond = (data: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

      if (query.includes('projects(')) {
        await respond({ projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } });
        return;
      }

      if (query.includes('project(id:')) {
        await respond({
          project: {
            name: 'Demo Project',
            startDate: isoOffsetDays(-10),
            targetDate: null,
            projectMilestones: { nodes: [] },
            issues: { nodes: allIssues },
            doneIssues: { nodes: [] },
          },
        });
        return;
      }

      if (query.includes('relations')) {
        await respond({
          issues: {
            nodes: allIssues.map((n) => ({
              id: n.id,
              identifier: n.identifier,
              relations: { nodes: [] },
              children: { nodes: [] },
            })),
          },
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await respond({
          workflowStates: {
            nodes: [
              { id: 'st-1', name: 'Backlog', type: 'backlog', position: 0 },
              { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
            ],
          },
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
    });

    await page.goto('/app');

    // Section exists, is excluded from export, and shows count of 25 issues
    const unscheduledSection = page.getByTestId('unscheduled-section');
    await expect(unscheduledSection).toBeVisible();
    await expect(unscheduledSection).toHaveAttribute('data-export-hide', 'true');
    await expect(unscheduledSection.getByTestId('unscheduled-count')).toHaveText('25');

    // The list container height is capped at 240px and scrolls
    const listContainer = page.getByTestId('unscheduled-list-container');
    await expect(listContainer).toBeVisible();
    const listClientHeight = await listContainer.evaluate((el) => el.clientHeight);
    const listScrollHeight = await listContainer.evaluate((el) => el.scrollHeight);
    expect(listClientHeight).toBeLessThanOrEqual(240);
    expect(listScrollHeight).toBeGreaterThan(listClientHeight);

    // Schedule table header remains visible within initial viewport without scrolling
    const thead = page.locator('thead');
    await expect(thead).toBeVisible();
    const theadBox = await thead.boundingBox();
    const viewport = page.viewportSize();
    expect(theadBox).not.toBeNull();
    expect(viewport).not.toBeNull();
    if (!theadBox || !viewport) return;
    expect(theadBox.y).toBeGreaterThan(0);
    expect(theadBox.y + theadBox.height).toBeLessThan(viewport.height);

    // Scheduled task bar is also visible in initial viewport
    const taskBar = page.locator('[data-task-bar="ENG-101"]');
    await expect(taskBar).toBeVisible();
    const taskBarBox = await taskBar.boundingBox();
    expect(taskBarBox).not.toBeNull();
    if (!taskBarBox) return;
    expect(taskBarBox.y + taskBarBox.height).toBeLessThan(viewport.height);

    // Collapsing toggle hides the list and expands back
    const unscheduledToggle = unscheduledSection.getByRole('button', { name: /Unscheduled/ });
    await unscheduledToggle.click();
    await expect(listContainer).toHaveCount(0);
    await unscheduledToggle.click();
    await expect(page.getByTestId('unscheduled-list-container')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('renders completed tasks inline with active tasks in one unified section', async ({ page }) => {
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

    await page.route('**/api/linear/graphql', async (route) => {
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;

      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { projects: { nodes: [{ id: 'proj-1', name: 'Unified Roadmap' }] } },
          }),
        });
        return;
      }

      if (query.includes('project(id:')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Unified Roadmap',
                startDate: isoOffsetDays(-14),
                targetDate: isoOffsetDays(20),
                projectMilestones: { nodes: [] },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-active-1',
                      identifier: 'ENG-101',
                      title: 'Design valve manifold',
                      description: `${startTagOffsetDays(-2)}\nManifold details`,
                      dueDate: isoOffsetDays(5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-active-2',
                      identifier: 'ENG-102',
                      title: 'Pressure test rig',
                      description: `${startTagOffsetDays(1)}\nTest details`,
                      dueDate: isoOffsetDays(9),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-102',
                      priority: 3,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                  ],
                },
                doneIssues: {
                  nodes: [
                    {
                      id: 'uuid-done-1',
                      identifier: 'ENG-100',
                      title: 'Finalize CAD model',
                      description: `${startTagOffsetDays(-10)}\nCAD completed early`,
                      dueDate: isoOffsetDays(-3),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-100',
                      priority: 1,
                      state: { name: 'Done', type: 'completed' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: '2026-01-05T12:00:00Z',
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                  ],
                },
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
            },
          }),
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              workflowStates: {
                nodes: [
                  { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
                  { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
                  { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
                ],
              },
            },
          }),
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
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
    await expect(doneBar).toContainText('✓ Done');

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
      const tipX = Number(headD?.match(/-?[\d.]+/g)?.[2]);
      const barBox = await page.locator('[data-task-bar="ENG-101"]').boundingBox();
      const innerBox = await exportTarget.locator('> div').boundingBox();
      if (!barBox || !innerBox) throw new Error('Missing bar/inner box');
      return { tipX, barLeft: barBox.x - innerBox.x, d };
    };
    const beforeZoom = await arrowEndsOnTarget();
    expect(beforeZoom.tipX).toBeCloseTo(beforeZoom.barLeft - 3, 0);
    await page.keyboard.press('+');
    await expect.poll(async () => (await arrow.getAttribute('d')) !== beforeZoom.d, { timeout: 5000 }).toBe(true);
    const afterZoom = await arrowEndsOnTarget();
    expect(afterZoom.tipX).toBeCloseTo(afterZoom.barLeft - 3, 0);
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
    const filterBar = page.getByTestId('filter-bar');
    const barBox = await filterBar.boundingBox();
    expect(barBox).not.toBeNull();
    if (!barBox) return;
    expect(barBox.x + barBox.width).toBeLessThanOrEqual(1280);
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

    // Priorities are deliberately mismatched with the states, so any priority colour would show
    const issue = (
      identifier: string,
      title: string,
      state: { name: string; type: string },
      startOffset: number | null,
      dueOffset: number,
      priority: number,
    ) => ({
      id: `uuid-${identifier}`,
      identifier,
      title,
      description: startOffset === null ? title : `${startTagOffsetDays(startOffset)}\n${title}`,
      dueDate: isoOffsetDays(dueOffset),
      url: `https://linear.app/bluecoreenergy/issue/${identifier}`,
      priority,
      state,
      createdAt: '2026-01-01T00:00:00Z',
      completedAt: state.type === 'completed' ? '2026-01-05T12:00:00Z' : null,
      assignee: { name: 'Andrew Phillips' },
      team: { id: 'team-1' },
      projectMilestone: null,
    });

    const started = { name: 'In Progress', type: 'started' };
    const todo = { name: 'Todo', type: 'unstarted' };

    await page.route('**/api/linear/graphql', async (route) => {
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;
      const reply = (data: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

      if (query.includes('projects(')) return reply({ projects: { nodes: [{ id: 'proj-1', name: 'State Colours' }] } });
      if (query.includes('externalLinks')) {
        return reply({
          project: { url: 'https://linear.app/bluecoreenergy/project/demo', externalLinks: { nodes: [] } },
        });
      }
      if (query.includes('project(id:')) {
        return reply({
          project: {
            name: 'State Colours',
            startDate: isoOffsetDays(-14),
            targetDate: isoOffsetDays(20),
            projectMilestones: { nodes: [] },
            issues: {
              nodes: [
                issue('ENG-301', 'Overdue while in progress', started, -6, -2, 4),
                issue('ENG-302', 'Being worked on', started, -1, 5, 1),
                issue('ENG-303', 'Should have started', todo, -3, 4, 1),
                issue('ENG-304', 'No start date', todo, null, 6, 1),
                issue('ENG-305', 'Starts later', todo, 2, 8, 1),
              ],
            },
            doneIssues: {
              nodes: [issue('ENG-300', 'Finished late', { name: 'Done', type: 'completed' }, -10, -4, 1)],
            },
          },
        });
      }
      if (query.includes('relations')) return reply({ issues: { nodes: [] } });
      if (query.includes('workflowStates')) {
        return reply({
          workflowStates: {
            nodes: [
              { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
              { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
              { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
            ],
          },
        });
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
    });

    await page.goto('/app');

    const bar = (id: string) => page.locator(`[data-task-bar="${id}"]`);
    await expect(bar('ENG-300')).toBeVisible();

    // Done wins over a missed due date; overdue wins over being in progress
    await expect(bar('ENG-300')).toHaveClass(/\bbar-done\b/);
    expect(await bar('ENG-300').evaluate((el) => getComputedStyle(el).backgroundImage)).toContain('rgb(34, 197, 94)');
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
    expect(backgrounds[0]).toContain('rgb(239, 68, 68)'); // overdue red
    expect(backgrounds[1]).toContain('rgb(59, 130, 246)'); // in-progress blue
    expect(backgrounds[2]).toContain('rgb(245, 158, 11)'); // late-start amber
    expect(backgrounds[3]).toContain('rgb(161, 161, 170)'); // not-started grey
    expect(new Set(backgrounds).size).toBe(4);
    // ...and the in-progress blue stays clear of the accent purple used for selection
    expect(backgrounds[1]).not.toContain('rgb(94, 106, 210)');

    expect(errors).toEqual([]);
  });

  test('renders overdue tasks ending verbatim on their due date without extending to today', async ({ page }) => {
    const errors = trackErrors(page);
    const mutations: string[] = [];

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
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;

      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } } }),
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
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Demo Project',
                startDate: isoOffsetDays(-15),
                targetDate: isoOffsetDays(10),
                projectMilestones: { nodes: [] },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-overdue-start',
                      identifier: 'ENG-201',
                      title: 'Overdue with start date',
                      description: `${startTagOffsetDays(-12)}\nStarted 12 days ago`,
                      dueDate: isoOffsetDays(-6),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-201',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-overdue-nostart',
                      identifier: 'ENG-202',
                      title: 'Overdue without start date',
                      description: 'No start tag',
                      dueDate: isoOffsetDays(-5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-202',
                      priority: 3,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-future',
                      identifier: 'ENG-203',
                      title: 'On-time future task',
                      description: `${startTagOffsetDays(-2)}\nActive task`,
                      dueDate: isoOffsetDays(3),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-203',
                      priority: 3,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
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
          body: JSON.stringify({ data: { issues: { nodes: [] } } }),
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] } },
          }),
        });
        return;
      }

      if (query.includes('issueUpdate')) {
        mutations.push(query);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { issueUpdate: { success: true } } }),
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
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

    // ENG-201 spans 7 days (-12d..-6d -> 196px)
    expect(Math.round(box201.width)).toBe(196);
    // ENG-202 spans 2 days (-6d..-5d -> 56px) and ends 1 day (28px) after ENG-201
    expect(Math.round(box202.width)).toBe(56);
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
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;

      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } },
          }),
        });
        return;
      }

      if (query.includes('project(id:')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Demo Project',
                startDate: isoOffsetDays(-10),
                targetDate: isoOffsetDays(20),
                projectMilestones: {
                  nodes: [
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
                },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-1',
                      identifier: 'ENG-101',
                      title: 'Design valve manifold',
                      description: `${startTagOffsetDays(-2)}\nManifold details`,
                      dueDate: isoOffsetDays(5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
                      projectMilestone: { id: 'ms-1' },
                    },
                    {
                      id: 'uuid-2',
                      identifier: 'ENG-102',
                      title: 'Pressure test rig',
                      description: `${startTagOffsetDays(1)}\nTest details`,
                      dueDate: isoOffsetDays(9),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-102',
                      priority: 3,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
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
            },
          }),
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              workflowStates: {
                nodes: [
                  { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
                  { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
                  { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
                ],
              },
            },
          }),
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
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

    // Right-clicking a header opens the picker, as does its header button
    await headers.nth(1).click({ button: 'right' });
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

    // Every optional column can be shown, and lands in the canonical order
    for (const label of ['Start date', 'Priority', 'Sub-issue progress']) {
      await picker.getByRole('checkbox', { name: label }).check();
    }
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

    // Back to a full set for the resize and reload checks below
    await page.getByRole('button', { name: 'Reset to defaults' }).click();
    for (const label of ['Start date', 'Priority', 'Sub-issue progress']) {
      await picker.getByRole('checkbox', { name: label }).check();
    }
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

    // The selection and widths survive a reload
    await page.reload();
    await expect(page.locator('[data-task-bar="ENG-101"]')).toBeVisible();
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
        variables?: Record<string, unknown>;
      } | null;
      if (await defaultScheduleMock.handle(route, payload)) return;
      const query = payload?.query ?? '';

      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } },
          }),
        });
        return;
      }

      if (query.includes('project(id:')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Demo Project',
                startDate: isoOffsetDays(-10),
                targetDate: isoOffsetDays(90),
                projectMilestones: { nodes: [] },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-1',
                      identifier: 'ENG-101',
                      title: 'Design valve manifold',
                      description: `${startTagOffsetDays(-2)}\nManifold details`,
                      dueDate: isoOffsetDays(5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-2',
                      identifier: 'ENG-102',
                      title: 'Commissioning phase',
                      description: `${startTagOffsetDays(40)}\nCommissioning`,
                      dueDate: isoOffsetDays(60),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-102',
                      priority: 3,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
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
          body: JSON.stringify({ data: { issues: { nodes: [] } } }),
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              workflowStates: {
                nodes: [
                  { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
                  { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
                ],
              },
            },
          }),
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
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
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;

      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } } }),
        });
        return;
      }

      if (query.includes('project(id:')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Demo Project',
                startDate: isoOffsetDays(-10),
                targetDate: isoOffsetDays(20),
                projectMilestones: { nodes: [] },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-1',
                      identifier: 'ENG-101',
                      title: 'Design valve manifold',
                      description: `${startTagOffsetDays(-2)}\nManifold details`,
                      dueDate: isoOffsetDays(5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-2',
                      identifier: 'ENG-102',
                      title: 'Pressure test rig',
                      description: `${startTagOffsetDays(1)}\nTest details`,
                      dueDate: isoOffsetDays(9),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-102',
                      priority: 3,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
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
          body: JSON.stringify({ data: { issues: { nodes: [] } } }),
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              workflowStates: {
                nodes: [
                  { id: 'st-1', name: 'Todo', type: 'unstarted', position: 0 },
                  { id: 'st-2', name: 'In Progress', type: 'started', position: 1 },
                  { id: 'st-3', name: 'Done', type: 'completed', position: 2 },
                ],
              },
            },
          }),
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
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
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;

      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } } }),
        });
        return;
      }

      if (query.includes('project(id:')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Demo Project',
                startDate: isoOffsetDays(-10),
                targetDate: isoOffsetDays(90),
                projectMilestones: { nodes: [] },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-1',
                      identifier: 'ENG-101',
                      title: 'Design valve manifold',
                      description: `${startTagOffsetDays(-2)}\nManifold details`,
                      dueDate: isoOffsetDays(5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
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
          body: JSON.stringify({ data: { issues: { nodes: [] } } }),
        });
        return;
      }

      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              workflowStates: {
                nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }],
              },
            },
          }),
        });
        return;
      }

      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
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
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;
      if (query.includes('viewer')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { viewer: { id: 'usr-1', name: 'Andrew Phillips' } } }),
        });
        return;
      }
      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } } }),
        });
        return;
      }
      if (query.includes('project(id:')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Demo Project',
                startDate: isoOffsetDays(-10),
                targetDate: isoOffsetDays(20),
                projectMilestones: { nodes: [] },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-1',
                      identifier: 'ENG-101',
                      title: 'Design valve manifold',
                      description: `${startTagOffsetDays(-2)}\nManifold details`,
                      dueDate: isoOffsetDays(5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
                      projectMilestone: null,
                    },
                    {
                      id: 'uuid-2',
                      identifier: 'ENG-102',
                      title: 'Pressure test rig',
                      description: `${startTagOffsetDays(1)}\nTest details`,
                      dueDate: isoOffsetDays(9),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-102',
                      priority: 3,
                      state: { name: 'Todo', type: 'unstarted' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Nate Jones' },
                      team: { id: 'team-1' },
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
          body: JSON.stringify({ data: { issues: { nodes: [] } } }),
        });
        return;
      }
      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] } },
          }),
        });
        return;
      }
      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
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
      const payload = route.request().postDataJSON() as { query?: string } | null;
      const query = payload?.query ?? '';
      if (await defaultScheduleMock.handle(route, payload)) return;
      if (query.includes('viewer')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { viewer: { id: 'usr-1', name: 'Andrew Phillips' } } }),
        });
        return;
      }
      if (query.includes('projects(')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { projects: { nodes: [{ id: 'proj-1', name: 'Demo Project' }] } } }),
        });
        return;
      }
      if (query.includes('project(id:')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              project: {
                name: 'Demo Project',
                startDate: isoOffsetDays(-5),
                targetDate: isoOffsetDays(15),
                projectMilestones: { nodes: [] },
                issues: {
                  nodes: [
                    {
                      id: 'uuid-1',
                      identifier: 'ENG-101',
                      title: 'Design valve manifold',
                      description: startTagOffsetDays(-2),
                      dueDate: isoOffsetDays(5),
                      url: 'https://linear.app/bluecoreenergy/issue/ENG-101',
                      priority: 2,
                      state: { name: 'In Progress', type: 'started' },
                      createdAt: '2026-01-01T00:00:00Z',
                      completedAt: null,
                      assignee: { name: 'Andrew Phillips' },
                      team: { id: 'team-1' },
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
          body: JSON.stringify({ data: { issues: { nodes: [] } } }),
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
      if (query.includes('workflowStates')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] } },
          }),
        });
        return;
      }
      await route.fulfill({ status: 400, body: JSON.stringify({ errors: [{ message: 'Unexpected query' }] }) });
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
});
