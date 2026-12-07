# GanttSmart

**The Gantt chart Linear is missing** — interactive timeline visualization for [Linear](https://linear.app) initiatives, projects, and issues. Drag to reschedule, filter from column headers, and manage dependencies.

<p>
  <a href="https://github.com/Blue-Core-Energy/ganttsmart/stargazers"><img src="https://img.shields.io/github/stars/Blue-Core-Energy/ganttsmart?style=flat-square&color=58a6ff&labelColor=161b22" alt="Stars" /></a>
  <a href="https://github.com/Blue-Core-Energy/ganttsmart/network/members"><img src="https://img.shields.io/github/forks/Blue-Core-Energy/ganttsmart?style=flat-square&color=58a6ff&labelColor=161b22" alt="Forks" /></a>
  <a href="https://github.com/Blue-Core-Energy/ganttsmart/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-f85149?style=flat-square&labelColor=161b22" alt="License" /></a>
  <img src="https://img.shields.io/badge/TypeScript-100%25-3178c6?style=flat-square&labelColor=161b22" alt="TypeScript" />
  <a href="https://github.com/Blue-Core-Energy/ganttsmart/commits/main"><img src="https://img.shields.io/github/last-commit/Blue-Core-Energy/ganttsmart?style=flat-square&color=8b949e&labelColor=161b22" alt="Last commit" /></a>
</p>

![GanttSmart Screenshot](docs/screenshot.png)

---

## What It Does

- **Interactive Gantt timeline** with start dates, due dates, and drag-to-reschedule (writes back to Linear via API)
- **Bars coloured by schedule state** — green (`Done`), red (`Overdue`), blue (`In progress`), amber (`Late to start`), and grey (`Not started`); priority stays in the `Priority` column
- **Folder-style breadcrumb navigation** — browse across Initiatives, Sub-initiatives, Projects, standalone (`None`) projects, and the Workspace root from the header breadcrumb explorer, with deep links (`?initiative=<id>`, `?project=<id>`, `?scope=workspace|none`) preserved across Linear OAuth
- **`selected level - 1` default collapse & lazy loading** — Workspace and Initiative views open with direct children collapsed at `selected level - 1`, and lazily fetch a Project's issues only when expanded so 50+ project initiatives stay fast
- **Initiative & Project planning** — inline edit titles, statuses, owners/leads, priorities, and start/target dates, drag bars to reschedule, reorder sibling rows, view Project milestones, and attach **Add to Linear** external links on Initiatives as well as Projects. Because Linear Initiatives do not have a native `startDate`, GanttSmart stores Initiative start dates in a `**GanttSmart Schedule**` block in `initiative.content` (stripped from the detail panel overview)
- **Header column search & column-header filters** — search inline in the `Issue` / `Item` column header (`Search tasks…` / `Search items…`) and filter by **Assignee**, **Status** (including completed visibility), or **Start** / **Due** date range (`DayPicker`) directly from column headers, with active filter chips in the bar above
- **Configurable columns (`ColumnPicker`)** — `ID`, `Issue`/`Item`, `Assignee`, `Status`, and `Due` by default, with `Start`, `Duration`, `Priority`, `Sub-issues`, `Blocked by`, and `Blocks` available from the Columns icon or by right-clicking any column header. Column visibility and resized widths persist in `localStorage`
- **Orthogonal dependency arrows & bi-directional connection dots** — uses Linear's native `blocks` / `blocked_by` relations with clean orthogonal routing (`DependencyArrows`), bi-directional left/right bar connection dots (`Escape` cancels mid-drag), schedule-conflict highlighting, cross-project rows/toggles, and inline `Blocked by` / `Blocks` cells (including multi-ID paste and cross-project Linear ID lookup)
- **Milestone markers** rendered as diamonds on the pinned milestone row (Project view) or inline on Project rows (Initiative/Workspace views), supporting both explicit dates and `~` issue-derived target dates
- **Progress bars** showing sub-issue completion percentage on each Gantt bar
- **Drag entire bars** to shift both start and due dates simultaneously, preserving workdays for issues (skipping weekends and Days Off) and calendar days for projects/initiatives
- **Days Off** — add company-wide closures (for example holidays or shutdowns) or one person's time off from **Days Off** in the Account menu. They are shaded on the timeline, excluded from workday counts, and open tasks that start or end on a new day off snap to the next workday (with Undo). Stored in Firestore (`nonWorkDays` collection) and shared by the whole team
- **Inline table editing & explanatory `InfoTooltip`s** — click **Issue** / **Item** titles, **Status**, **Assignee**, **Priority**, **Start** / **Due** dates, **Duration** (`Nd` workdays for issues, calendar days for projects/initiatives), or **Blocked by** / **Blocks** dependencies directly in the table, with concise `InfoTooltip` hints on schedule headers, `Days Off`, `ColumnPicker`, and cross-project controls
- **Slide-out detail panel** — click any bar (or press `Enter` / `Space` / `i`) for full details, description, dependency links, and a direct link to Linear
- **Real-time sync** — auto-polls Linear every 30 seconds (paused during pending mutations)
- **Undo** — `Ctrl+Z` / `Cmd+Z` to revert date, status, title, assignee, priority, or dependency edits
- **Export & Theme** — PNG (`html-to-image`), PDF (`jsPDF`), or browser print, plus **Dark / Light / System** theme switcher and the header **Legend** popover
- **Resizable columns & direct timeline zoom/pan** — `Ctrl/Cmd + scroll` (or pinch) to zoom, drag the timeline ruler or background to pan, or press `+` / `-`, with automatic day / week / month / quarter granularity (quarter zoom keeps multi-year roadmaps readable down to `0.5px/day`)
- **Keyboard shortcuts** for power users

---

## Quick Start

```bash
git clone https://github.com/Blue-Core-Energy/ganttsmart.git
cd ganttsmart
npm ci
```

Copy `.env.example` to `.env`, fill in your local Linear OAuth app credentials, and run both the backend API server and Vite dev server:

```bash
# Terminal 1: Hono API server on :8080
# Note: `npm run dev:server` uses `tsx watch`, which does NOT auto-load `.env`.
# Either export the variables in your shell or pass --env-file=.env:
npx tsx watch --env-file=.env server/src/index.ts

# Terminal 2: Vite dev server on :5173 (proxies /api -> localhost:8080)
npm run dev
```

Then open [http://localhost:5173](http://localhost:5173).

---

## Tech Stack

| Category | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, React Router 7, `react-day-picker` |
| **Auth** | Google Cloud Identity-Aware Proxy (IAP) (`jose` JWT verification) |
| **Linear** | OAuth 2.0 (PKCE + HMAC-signed state) + GraphQL API relayed via `server/` |
| **Backend** | Hono (`@hono/node-server`, Node.js 22+) + Google Cloud Firestore (`@google-cloud/firestore`) |
| **Export** | `html-to-image`, `jsPDF` |
| **Testing** | Vitest (`happy-dom`), Playwright (Chromium, Firefox, WebKit) |
| **Hosting** | Google Cloud Run (`Dockerfile`, `cloudbuild.yaml`) |

---

## Architecture

```
ganttsmart/
├── src/
│   ├── api/              # Linear GraphQL queries + mutations + rate limiting
│   ├── backend/          # GCP same-origin API client + auth hook
│   ├── components/       # React UI components
│   │   ├── GanttChart       # Calendar ruler, column search/filters, milestones, rows, arrows
│   │   ├── GanttRow         # Issue/Project/Initiative row with inline cells & bar drag handles
│   │   ├── FolderBreadcrumb # Cascading Initiative / Project scope switcher
│   │   ├── ColumnFilterPopover # Assignee, Status, and DayPicker date-range column filters
│   │   ├── ColumnPicker     # Show/hide optional schedule columns
│   │   ├── DependencyArrows # v3 orthogonal dependency router + interactive hit targets
│   │   ├── DetailPanel      # Lazy-loaded slide-out drawer for issues, projects, initiatives
│   │   ├── MilestonePanel   # Lazy-loaded milestone drawer + inline date rescheduling
│   │   ├── DaysOffDialog    # Lazy-loaded company & personal Days Off manager
│   │   ├── FeedbackDialog   # Lazy-loaded Linear Feature Request / Bug Report dialog
│   │   ├── FilterBar        # Cross-project toggles, load-all prompt, and active filter chips
│   │   ├── Header           # Breadcrumb, Sync, Feedback, Legend, Account/Export/Theme menu
│   │   └── ...              # InfoTooltip, CellMenu, DependencyCellPopover, Onboarding, Toast
│   ├── hooks/            # useAuth, useDaysOff, useLinearData, useTheme
│   ├── pages/            # NotFound
│   ├── utils/            # Export, layout, scheduleColumns, scheduleState, workspaceTree, date
│   └── types.ts          # Shared TypeScript types
├── server/
│   ├── src/              # Hono API server, IAP JWT verification, Linear OAuth/relay, Firestore store
│   └── test/             # Server unit, route, security, and Firestore emulator tests
├── e2e/                  # Playwright E2E suite (Chrome, Firefox, WebKit)
├── docs/                 # GCP deployment guide, screenshots, architecture specs
├── Dockerfile            # Production Cloud Run container (frontend + Node server)
├── cloudbuild.yaml       # Cloud Build auto-deploy on push to main
├── firestore.rules       # Locked client rules (server IAM only)
└── .env.example          # Environment variable template
```

---

## Environment Variables & Self-hosting on Google Cloud

GanttSmart runs on Google Cloud: one Cloud Run container serves both the React app and the Hono API (`server/`), Firestore stores Linear OAuth tokens and the team's shared Days Off calendar (`nonWorkDays`), and Identity-Aware Proxy (IAP) restricts sign-in to one Google Workspace domain (`bluecore.energy` by default).

### Required Local Dev Environment Variables (`server/`)

All 5 variables below are validated at startup in `server/src/config.ts` for local development (`npm run dev:server`):

| Variable | Example (local dev) | Notes |
|---|---|---|
| `DEV_USER_EMAIL` | `dev@bluecore.energy` | Local dev IAP bypass (must match `ALLOWED_EMAIL_DOMAIN`). Refused if `NODE_ENV=production`, `IAP_AUDIENCE`, or `K_SERVICE` is set |
| `APP_ORIGIN` | `http://localhost:5173` | Allowed `Origin` for state-changing (`POST`/`PUT`/`PATCH`/`DELETE`) CSRF checks |
| `LINEAR_CLIENT_ID` | `...` | Linear OAuth application client ID |
| `LINEAR_CLIENT_SECRET` | `...` | Linear OAuth application client secret (also used to HMAC-sign OAuth state cookies) |
| `LINEAR_REDIRECT_URI` | `http://localhost:5173/api/linear/callback` | Must match the callback URL configured in your Linear OAuth app |

> **Note on `tsx watch` and `.env`:** `npm run dev:server` runs `tsx watch server/src/index.ts`, which does **not** load `.env` files automatically. Export the variables in your shell or run `npx tsx watch --env-file=.env server/src/index.ts`.

### Optional Server & Frontend Variables

| Variable | Default / Example | Notes |
|---|---|---|
| `PORT` | `8080` | HTTP listen port |
| `ALLOWED_EMAIL_DOMAIN` | `bluecore.energy` | Allowed email domain checked against IAP / dev identity |
| `IAP_AUDIENCE` | `/projects/.../backendServices/...` | Required in production (or whenever `DEV_USER_EMAIL` is unset) |
| `STATIC_DIR` | `dist` | Directory holding the built Vite frontend |
| `FIRESTORE_EMULATOR_HOST` | `127.0.0.1:8085` | Enables `server/test/store.firestore.test.ts` during `npm test` |
| `VITE_FEEDBACK_PROJECT_URL` | `https://linear.app/bluecoreenergy/project/...` | Overrides the Linear target project for the in-app **Feedback** dialog |
| `VITE_FEEDBACK_TEAM_KEY` | `IT` | Overrides the Linear team key for the in-app **Feedback** dialog |

### Linear OAuth Callback & Deep-Link Redirects

- Register `<APP_ORIGIN>/api/linear/callback` (for example `https://ganttsmart.bluecore.energy/api/linear/callback` in production, or `http://localhost:5173/api/linear/callback` in local dev) as the callback URL in your Linear OAuth app.
- `/api/linear/authorize` saves any active `?project=`, `?initiative=`, or `?scope=workspace|none` query parameter in short-lived `HttpOnly` cookies and `/api/linear/callback` redirects back to `/app` (or `<APP_ORIGIN>/app*` with the preserved deep-link query parameters).

The container image (`Dockerfile`) builds both the frontend and server, and `cloudbuild.yaml` redeploys on every push to `main`. For the full step-by-step Cloud Shell deployment guide (project, Firestore, Linear OAuth app, load balancer, IAP, DNS, monitoring, and Cloud Build), see [docs/gcp-deployment.md](docs/gcp-deployment.md).

---

## Keyboard Shortcuts

| Context | Key | Action |
|---|---|---|
| **Global** | `R` | Sync / refresh data from Linear |
| **Global** | `+` / `=` | Zoom in |
| **Global** | `-` / `_` | Zoom out |
| **Global** | `Ctrl+Z` / `Cmd+Z` | Undo last schedule or field edit |
| **Global** | `Escape` | Clear header search (when focused), cancel drag, deselect arrow, or close active popovers/dialogs |
| **Table Row** | `ArrowUp` / `ArrowDown` | Move focus between schedule rows |
| **Table Row** | `Alt+ArrowUp` / `Alt+ArrowDown` | Reorder sibling row up / down |
| **Table Row** | `Enter` / `Space` / `i` | Open detail panel for the focused row |
| **Table Row** | `F2` | Inline rename row title |
| **Table Row** | `S` | Open inline Status dropdown |
| **Milestones** | `ArrowLeft` / `ArrowRight` | Reschedule focused milestone diamond by ±1 day |
| **Milestones** | `Enter` / `Space` | Open milestone details drawer |
| **Dependency Arrow** | `Enter` / `Space` | Select / deselect arrow |
| **Dependency Arrow** | `Delete` / `Backspace` | Remove selected dependency arrow (outside text inputs) |
| **Dependency Popover** | `Backspace` | Remove last dependency chip when input is empty |
| **Column Resize** | `ArrowLeft` / `ArrowRight` (`+ Shift`) | Resize focused column separator |
| **Breadcrumb Popover** | `ArrowUp` / `ArrowDown` / `Enter` | Navigate and open Initiative / Project scopes |

---

## Contributing

Contributions welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, formatting, linting, Vitest + Firestore emulator tests, Playwright E2E tests (Chrome, Firefox, WebKit), and CI requirements.

1. Fork the repo
2. Create your branch (`git checkout -b feat/your-feature`)
3. Commit your changes
4. Open a Pull Request

---

## License

**AGPL-3.0** for non-commercial use. **Commercial license** required for any commercial use.

| Use Case | Allowed? |
|---|---|
| Personal / research / educational | Yes |
| Self-hosted (non-commercial) | Yes, with attribution |
| Fork and modify (non-commercial) | Yes, share source under AGPL-3.0 |
| Commercial use / SaaS / rebranding | Requires commercial license |

See [LICENSE](LICENSE) for full terms. For commercial licensing, contact the maintainer.

Copyright (C) 2025-2026 sideq.io. All rights reserved.

---

## Authors

- **Michel Bitar** — [GitHub](https://github.com/MichelBitar99)
- **Anthony Badran** — [GitHub](https://github.com/anthonybadran)

## Contributors

<a href="https://github.com/Blue-Core-Energy/ganttsmart/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Blue-Core-Energy/ganttsmart&max=10" />
</a>
