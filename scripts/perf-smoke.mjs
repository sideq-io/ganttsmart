import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env['PERF_SMOKE_PORT'] || 4199);
const BASE_URL = `http://127.0.0.1:${String(PORT)}`;
const ROW_COUNT = 500;

function isoOffsetDays(offset) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  const y = String(d.getFullYear());
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/me`);
      if (res.ok) return;
    } catch {
      // retry until timeout
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

function makeIssues(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `u-${String(i)}`,
    identifier: `ENG-${String(i + 1)}`,
    title: `Smoke Task ${String(i + 1)}`,
    description: `**GanttSmart Schedule**\nstart: ${isoOffsetDays((i % 20) - 5)}`,
    dueDate: isoOffsetDays((i % 20) + 7),
    url: `https://linear.app/bluecoreenergy/issue/ENG-${String(i + 1)}`,
    priority: (i % 4) + 1,
    state: { id: 'st-1', name: 'In Progress', type: 'started' },
    createdAt: '2026-01-01T00:00:00Z',
    completedAt: null,
    assignee: { id: 'usr-1', name: 'Demo User' },
    team: { id: 'team-1' },
    projectMilestone: null,
  }));
}

async function main() {
  if (
    !fs.existsSync(path.join(ROOT, 'dist', 'index.html')) ||
    !fs.existsSync(path.join(ROOT, 'server-dist', 'index.js'))
  ) {
    throw new Error('Build dist/ and server-dist/ first: npm run build && npm run build:server');
  }

  const server = spawn('node', ['server-dist/index.js'], {
    cwd: ROOT,
    stdio: 'pipe',
    env: {
      ...process.env,
      PORT: String(PORT),
      APP_ORIGIN: BASE_URL,
      DEV_USER_EMAIL: 'dev@bluecore.energy',
      LINEAR_CLIENT_ID: 'smoke-client-id',
      LINEAR_CLIENT_SECRET: 'smoke-client-secret',
      LINEAR_REDIRECT_URI: `${BASE_URL}/api/linear/callback`,
      STATIC_DIR: 'dist',
    },
  });

  let browser;
  try {
    await waitForServer(BASE_URL);

    const issues = makeIssues(ROW_COUNT);
    const hasSystemChrome = fs.existsSync('/opt/google/chrome/chrome');
    browser = await chromium.launch(hasSystemChrome ? { channel: 'chrome' } : {});
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    await page.addInitScript(() => {
      localStorage.setItem('gantt_onboarding_done', '1');
      localStorage.setItem('gantt_theme', 'dark');
      localStorage.setItem('linear_selected_project', 'proj-1');
    });

    await page.route('**/api/me', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ email: 'dev@bluecore.energy', linearConnected: true }),
      }),
    );

    await page.route('**/api/linear/graphql', (route) => {
      const payload = route.request().postDataJSON();
      const query = payload?.query ?? '';
      const reply = (data) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });

      if (query.includes('InitiativesDirectory')) {
        return reply({ initiatives: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } });
      }
      if (query.includes('projectStatuses(')) {
        return reply({
          projectStatuses: { nodes: [{ id: 'ps-started', name: 'In Progress', type: 'started', position: 1 }] },
        });
      }
      if (query.includes('ExternalProjectMilestones')) {
        return reply({ projects: { nodes: [] } });
      }
      if (query.includes('projects(')) {
        return reply({
          projects: {
            nodes: [
              {
                id: 'proj-1',
                name: 'Smoke Project',
                slugId: 'SMOKE',
                description: '',
                url: 'https://linear.app/bluecoreenergy/project/smoke',
                startDate: isoOffsetDays(-10),
                startDateResolution: null,
                targetDate: isoOffsetDays(40),
                targetDateResolution: null,
                priority: 2,
                completedAt: null,
                canceledAt: null,
                status: { id: 'ps-started', name: 'In Progress', type: 'started' },
                lead: { id: 'usr-1', name: 'Demo User' },
                initiatives: { nodes: [] },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        });
      }
      if (query.includes('viewer')) return reply({ viewer: { id: 'usr-1', name: 'Demo User' } });
      if (query.includes('project(id:')) {
        return reply({
          project: {
            name: 'Smoke Project',
            startDate: isoOffsetDays(-10),
            targetDate: isoOffsetDays(40),
            projectMilestones: { nodes: [] },
            issues: { nodes: issues, pageInfo: { hasNextPage: false, endCursor: null } },
            doneIssues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
          },
        });
      }
      if (query.includes('relations') || query.includes('ScheduleComments')) {
        return reply({ issues: { nodes: [] } });
      }
      if (query.includes('workflowStates')) {
        return reply({
          workflowStates: { nodes: [{ id: 'st-1', name: 'In Progress', type: 'started', position: 0 }] },
        });
      }
      if (query.includes('issueUpdate')) {
        return reply({ issueUpdate: { success: true } });
      }
      return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: query }) });
    });

    const tLoad0 = performance.now();
    await page.goto(`${BASE_URL}/app`, { waitUntil: 'domcontentloaded' });
    await page
      .locator('[data-task-bar]')
      .nth(ROW_COUNT - 1)
      .waitFor({ state: 'attached', timeout: 15000 });
    const initialLoadMs = performance.now() - tLoad0;

    // 1. Single-row title edit commit latency
    const titleCell = page.locator('[data-task-title="ENG-1"]');
    await titleCell.dblclick();
    const input = page.locator('input[data-inline-edit="title"]');
    await input.fill('Smoke Task 1 Edited');
    const tEdit0 = performance.now();
    await input.press('Enter');
    await page.locator('[data-task-title="ENG-1"]', { hasText: 'Smoke Task 1 Edited' }).waitFor({ state: 'visible' });
    const editCommitMs = performance.now() - tEdit0;

    // 2. Scroll frame timing over 10 animation frames
    const scrollStats = await page.evaluate(async () => {
      const el = document.getElementById('gantt-export-target');
      if (!el) return { frames: 0, avgFrameMs: 0, maxFrameMs: 0 };
      const deltas = [];
      let prev = performance.now();
      for (let i = 0; i < 10; i++) {
        el.scrollTop += 180;
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        deltas.push(now - prev);
        prev = now;
      }
      return {
        frames: deltas.length,
        avgFrameMs: Math.round((deltas.reduce((a, b) => a + b, 0) / deltas.length) * 100) / 100,
        maxFrameMs: Math.round(Math.max(...deltas) * 100) / 100,
      };
    });

    // 3. Bar drag latency
    const bar = page.locator('[data-task-bar="ENG-1"]');
    const box = await bar.boundingBox();
    let dragMs = 0;
    if (box) {
      const tDrag0 = performance.now();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 56, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
      dragMs = performance.now() - tDrag0;
    }

    console.log(
      JSON.stringify(
        {
          rows: ROW_COUNT,
          initialLoadMs: Math.round(initialLoadMs * 100) / 100,
          editCommitMs: Math.round(editCommitMs * 100) / 100,
          scroll: scrollStats,
          dragMs: Math.round(dragMs * 100) / 100,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser?.close();
    server.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
