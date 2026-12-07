# GanttSmart

**The Gantt chart Linear is missing** — interactive timeline visualization for [Linear](https://linear.app) projects. Drag to reschedule, filter by team, and manage dependencies.

<p>
  <a href="https://github.com/sideq-io/ganttsmart/stargazers"><img src="https://img.shields.io/github/stars/sideq-io/ganttsmart?style=flat-square&color=58a6ff&labelColor=161b22" alt="Stars" /></a>
  <a href="https://github.com/sideq-io/ganttsmart/network/members"><img src="https://img.shields.io/github/forks/sideq-io/ganttsmart?style=flat-square&color=58a6ff&labelColor=161b22" alt="Forks" /></a>
  <a href="https://github.com/sideq-io/ganttsmart/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-f85149?style=flat-square&labelColor=161b22" alt="License" /></a>
  <img src="https://img.shields.io/badge/TypeScript-100%25-3178c6?style=flat-square&labelColor=161b22" alt="TypeScript" />
  <a href="https://github.com/sideq-io/ganttsmart/commits/main"><img src="https://img.shields.io/github/last-commit/sideq-io/ganttsmart?style=flat-square&color=8b949e&labelColor=161b22" alt="Last commit" /></a>
</p>

![GanttSmart Screenshot](docs/screenshot.png)


---

## What It Does

- **Interactive Gantt timeline** with start dates, due dates, and drag-to-reschedule (writes back to Linear via API)
- **Bars coloured by schedule state** — green when done, red when overdue, blue when in progress, amber when it should have started, grey when not started yet (priority stays in the Priority column)
- **Folder-style breadcrumb navigation** — browse across Workspace, Initiatives, Sub-initiatives, and Projects from the header breadcrumb explorer, with deep links (`?initiative=<id>`, `?project=<id>`, `?scope=workspace`) preserved across Linear OAuth
- **`selected level - 1` default collapse & lazy loading** — Workspace and Initiative views start with direct children (Sub-initiatives and Projects) collapsed at `selected level - 1`, and lazily fetch a Project's issues only when expanded so 50+ project initiatives stay fast
- **Initiative & Project planning** — inline edit titles, statuses, owners/leads, and start/target dates, drag bars to reschedule, reorder sibling rows, view Project milestones, and attach **Add to Linear** external links on Initiatives as well as Projects. Because Linear Initiatives do not have a native `startDate`, GanttSmart stores Initiative start dates in a `**GanttSmart Schedule**` block in `initiative.content` (stripped from the detail panel overview)
- **Smart filtering** by assignee, status, and date range from column headers — with instant search across all tasks
- **Dependency arrows** between blocking/blocked issues (uses Linear's native relations) with bi-directional bar connection dots — drag from either the left `Blocked by` or right `Blocks` handle on any task bar, and press `Escape` to cancel mid-drag
- **Milestone markers** rendered as diamonds on the timeline
- **Progress bars** showing sub-issue completion percentage on each Gantt bar
- **Drag entire bars** to shift both start and due dates simultaneously, keeping the workday count (weekends and days off are skipped)
- **Days Off** — add company-wide closures (for example holidays or shutdowns) or one person's time off from **Days Off** in the account menu. They are shaded on the timeline, left out of workday counts, and any open task that starts or ends on a new day off moves to the next workday (with Undo). Stored in Firestore (`nonWorkDays` collection) and shared by the whole team
- **Inline table editing** — click **Issue** / **Item** titles, **Status**, **Assignee**, **Priority**, **Start** / **Due** dates, **Duration** (workdays for issues, calendar days for projects/initiatives, e.g. `5d`), or **Blocked by** / **Blocks** dependencies directly in the table (including multi-ID paste and cross-project Linear ID lookup)
- **Slide-out detail panel** — click any bar for full issue details, description, and a direct link to Linear
- **Real-time sync** — auto-polls Linear every 30 seconds
- **Undo** — `Ctrl+Z` to revert any drag or status change
- **Export** — PNG, PDF, or browser print
- **Dark / Light / System** theme toggle
- **Configurable columns** — `ID`, `Issue`, `Assignee`, `Status`, and `Due` by default, with `Start`, `Duration`, `Priority`, `Sub-issues`, `Blocked by`, and `Blocks` available from the column picker (right-click any column header). Your choice and column widths are remembered
- **Resizable columns** and **direct timeline zoom & pan** (Ctrl/Cmd+scroll or pinch to zoom, drag background to pan, or `+` / `-` keys) with automatic day / week / month / `'quarter'` granularity (`'quarter'` keeps multi-year roadmaps readable down to `0.5px/day`)
- **Keyboard shortcuts** for power users

---

## Quick Start

```bash
git clone https://github.com/Blue-Core-Energy/ganttsmart.git
cd ganttsmart
npm ci
```

For local development, run the backend API (`npm run dev:server` with `DEV_USER_EMAIL` and the variables in `server/src/config.ts` set) alongside the Vite dev server (`npm run dev`), then open [localhost:5173](http://localhost:5173). See `.env.example` and [docs/gcp-deployment.md](docs/gcp-deployment.md).

---

## Tech Stack

| Category | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4 |
| **Auth** | Google Cloud Identity-Aware Proxy (IAP) |
| **Linear** | OAuth 2.0 + GraphQL API (relayed via `server/`) |
| **Backend** | Hono (Node.js) + Google Cloud Firestore |
| **Export** | html-to-image, jsPDF |
| **Hosting** | Google Cloud Run (`Dockerfile`, `cloudbuild.yaml`) |

---

## Architecture

```
ganttsmart/
├── src/
│   ├── api/              # Linear GraphQL queries + mutations
│   ├── backend/          # GCP same-origin API client + auth hook
│   ├── components/       # React components
│   │   ├── GanttChart       # Main chart with calendar, rows, dependency arrows
│   │   ├── GanttRow         # Individual task/project/initiative row with drag handles
│   │   ├── DetailPanel      # Slide-out detail panel for issues, projects, and initiatives
│   │   ├── FilterBar        # Search and Legend controls
│   │   ├── FolderBreadcrumb # Workspace / Initiative / Project breadcrumb navigation
│   │   └── ...              # Header, DaysOffDialog, MilestonePanel, Toast, etc.
│   ├── hooks/            # useAuth, useDaysOff, useLinearData, useTheme
│   ├── pages/            # NotFound
│   ├── utils/            # Export helpers, layout, columns, workspace tree
│   └── types.ts          # Shared TypeScript types
├── server/
│   └── src/              # Hono API server, IAP identity verification, Linear OAuth/relay, Firestore store
├── e2e/                  # Playwright E2E suite
├── Dockerfile            # Production Cloud Run container (frontend + Node server)
├── cloudbuild.yaml       # Cloud Build auto-deploy on push to main
└── .env.example          # Environment template
```

---

## Environment Variables & Self-hosting on Google Cloud

GanttSmart runs on Google Cloud: one Cloud Run container serves the React app and the Node API (`server/`), Firestore stores Linear OAuth tokens and the team's shared Days Off calendar (`nonWorkDays`), and Identity-Aware Proxy (IAP) restricts sign-in to one Google Workspace domain.

See `.env.example` and `server/src/config.ts` for runtime configuration (`PORT`, `APP_ORIGIN`, `IAP_AUDIENCE`, `DEV_USER_EMAIL`, `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`, `LINEAR_REDIRECT_URI`).

The container image (`Dockerfile`) builds both the frontend and server, and `cloudbuild.yaml` redeploys on every push to `main`. For the full step-by-step setup in Cloud Shell (project, Firestore, Linear OAuth app, load balancer, IAP, DNS, and Cloud Build), see [docs/gcp-deployment.md](docs/gcp-deployment.md).

---

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `R` | Refresh data |
| `+` / `=` | Zoom in |
| `-` / `_` | Zoom out |
| `Ctrl+Z` / `Cmd+Z` | Undo last action |
| `Escape` | Clear search / close panels |

---

## Contributing

Contributions welcome. Please open an issue first to discuss what you'd like to change.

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

<a href="https://github.com/sideq-io/ganttsmart/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=sideq-io/ganttsmart&max=10" />
</a>

---

<p align="center">
  <a href="https://ganttsmart.com">ganttsmart.com</a>
</p>
