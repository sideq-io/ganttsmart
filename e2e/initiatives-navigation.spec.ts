import { expect, test } from '@playwright/test';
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

    // Project ID cell renders uppercased slugId (not generic PROJ) and fits without horizontal clipping
    const coreIdCell = page.locator('tr[data-row-key="proj:proj-core"] td[data-column-key="id"]');
    await expect(coreIdCell).toHaveText('9F8E7D6C5B4A');
    expect(await coreIdCell.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    // Sub-initiative Operations Software starts collapsed; expanding reveals Ops MVP
    const initToggle = page.locator('[data-collapse-toggle="init:init-ops"]');
    await expect(initToggle).toHaveAttribute('aria-expanded', 'false');
    await initToggle.click();
    await expect(initToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"]')).toBeVisible();
    await expect(
      page.locator('tr[data-row-key="init:init-ops/proj:proj-ops-mvp"] td[data-column-key="id"]'),
    ).toHaveText('A1B2C3D4E5F6');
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
    await expect(page.getByText('9F8E7D6C5B4A')).toHaveCount(2);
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

    // Rename BC15 Gen 1 inline
    const initRow = page.locator('tr[data-row-key="init:init-root"]');
    await initRow.locator('[data-task-title="init:init-root"]').dblclick();
    const titleInput = initRow.locator('input[data-inline-edit="title"]');
    await titleInput.fill('BC15 Gen 1 Updated');
    await titleInput.press('Enter');

    await expect(page.getByText('Renamed BC15 Gen 1')).toBeVisible();
    await expect.poll(() => initiativeUpdates.some((u) => u.input['name'] === 'BC15 Gen 1 Updated')).toBe(true);

    // Undo rename with Ctrl+Z (wait for toast Undo button so undo stack is guaranteed committed)
    await page.keyboard.press('Control+z');
    await expect.poll(() => initiativeUpdates.some((u) => u.input['name'] === 'BC15 Gen 1')).toBe(true);

    // Drag Initiative bar horizontally -> clears targetDateResolution, then Ctrl+Z restores 'year'
    const initBar = page.locator('[data-task-bar="init:init-root"]');
    const initBox = await initBar.boundingBox();
    expect(initBox).not.toBeNull();
    if (!initBox) return;
    const initDragStartX = initBox.x + Math.min(80, initBox.width / 2);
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
    await projRow.locator('[data-status-cell="proj:proj-core"]').click();
    await page.getByRole('option', { name: 'In Progress' }).click();
    await expect(page.getByText('Status → In Progress')).toBeVisible();
    await expect.poll(() => projectUpdates.some((u) => u.input['statusId'] === 'ps-started')).toBe(true);

    // Drag Shared Core bar horizontally -> clears targetDateResolution to null
    const projBar = page.locator('[data-task-bar="proj:proj-core"]');
    const box = await projBar.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    const dragStartX = box.x + Math.min(80, box.width / 2);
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
});
