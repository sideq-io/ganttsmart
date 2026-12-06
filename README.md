# GanttSmart

**The Gantt chart Linear is missing** — interactive timeline visualization for [Linear](https://linear.app) projects. Drag to reschedule, filter by team, share with clients.

<p>
  <a href="https://github.com/sideq-io/ganttsmart/stargazers"><img src="https://img.shields.io/github/stars/sideq-io/ganttsmart?style=flat-square&color=58a6ff&labelColor=161b22" alt="Stars" /></a>
  <a href="https://github.com/sideq-io/ganttsmart/network/members"><img src="https://img.shields.io/github/forks/sideq-io/ganttsmart?style=flat-square&color=58a6ff&labelColor=161b22" alt="Forks" /></a>
  <a href="https://github.com/sideq-io/ganttsmart/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-f85149?style=flat-square&labelColor=161b22" alt="License" /></a>
  <img src="https://img.shields.io/badge/TypeScript-100%25-3178c6?style=flat-square&labelColor=161b22" alt="TypeScript" />
  <a href="https://github.com/sideq-io/ganttsmart/commits/main"><img src="https://img.shields.io/github/last-commit/sideq-io/ganttsmart?style=flat-square&color=8b949e&labelColor=161b22" alt="Last commit" /></a>
</p>

<p>
  <a href="https://ganttsmart.com"><img src="https://img.shields.io/badge/🌐_WEB_APP-GANTTSMART.COM-238636?style=for-the-badge&labelColor=161b22" alt="Web App" /></a>
</p>

<p>
  <a href="https://ganttsmart.com">ganttsmart.com</a>
</p>

![GanttSmart Screenshot](docs/screenshot.png)


---

## What It Does

- **Interactive Gantt timeline** with start dates, due dates, and drag-to-reschedule (writes back to Linear via API)
- **Bars coloured by schedule state** — green when done, red when overdue, blue when in progress, amber when it should have started, grey when not started yet (priority stays in the Priority column)
- **Folder-style breadcrumb navigation** — browse across Workspace, Initiatives, Sub-initiatives, and Projects from the header breadcrumb explorer, with deep links (`?initiative=<id>`, `?project=<id>`, `?scope=workspace`) preserved across Linear OAuth
- **`selected level - 1` default collapse & lazy loading** — Workspace and Initiative views start with direct children (Sub-initiatives and Projects) collapsed at `selected level - 1`, and lazily fetch a Project's issues only when expanded so 50+ project initiatives stay fast
- **Initiative & Project planning** — inline edit titles, statuses, owners/leads, and start/target dates, drag bars to reschedule, reorder sibling rows, view Project milestones, and attach **Add to Linear** external links on Initiatives as well as Projects. Because Linear Initiatives do not have a native `startDate`, GanttSmart stores Initiative start dates in a `**GanttSmart Schedule**` block in `initiative.content` (stripped from the detail panel overview)
- **Smart filtering** by assignee, status, and date range from one Filter dropdown — with instant search across all tasks
- **Dependency arrows** between blocking/blocked issues (uses Linear's native relations) with bi-directional bar connection dots — drag from either the left `Blocked by` or right `Blocks` handle on any task bar, and press `Escape` to cancel mid-drag
- **Milestone markers** rendered as diamonds on the timeline
- **Progress bars** showing sub-issue completion percentage on each Gantt bar
- **Drag entire bars** to shift both start and due dates simultaneously, keeping the workday count (weekends and days off are skipped)
- **Days Off** — add company-wide closures (for example holidays or shutdowns) or one person's time off from **Days Off** in the account menu. They are shaded on the timeline, left out of workday counts, and any open task that starts or ends on a new day off moves to the next workday (with Undo). The calendar is stored by the backend: shared by the whole team on Google Cloud, per account on Supabase (apply `supabase/migrations/009_create_non_work_days.sql`)
- **Inline table editing** — click **Issue** / **Item** titles, **Status**, **Assignee**, **Priority**, **Start** / **Due** dates, **Duration** (workdays for issues, calendar days for projects/initiatives, e.g. `5d`), or **Blocked by** / **Blocks** dependencies directly in the table (including multi-ID paste and cross-project Linear ID lookup)
- **Slide-out detail panel** — click any bar for full issue details, description, and a direct link to Linear
- **Shareable roadmap links** — public or password-protected URLs for external stakeholders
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
git clone https://github.com/sideq-io/ganttsmart.git
cd ganttsmart
npm install
npm run dev
```

Open [localhost:5173](http://localhost:5173). You'll need Supabase and Linear OAuth credentials — see [Environment Variables](#environment-variables) below.

---

## Tech Stack

| Category | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4 |
| **Auth** | Supabase Auth (email/password + Google OAuth, or optional Keycloak OAuth) |
| **Linear** | OAuth 2.0 + GraphQL API |
| **Backend** | Supabase Edge Functions (Deno), PostgreSQL with RLS |
| **Export** | html-to-image, jsPDF |
| **Hosting** | Netlify (auto-deploy from `main`) |

---

## Architecture

```
ganttsmart/
├── src/
│   ├── api/              # Linear GraphQL queries + mutations
│   ├── components/       # React components
│   │   ├── GanttChart       # Main chart with calendar, rows, dependency arrows
│   │   ├── GanttRow         # Individual task/project/initiative row with drag handles
│   │   ├── DetailPanel      # Slide-out detail panel for issues, projects, and initiatives
│   │   ├── FilterBar        # Search and the Filter dropdown
│   │   ├── FolderBreadcrumb # Workspace / Initiative / Project breadcrumb navigation
│   │   ├── ShareDialog      # Shareable link management
│   │   └── ...              # AuthPage, Toast, etc.
│   ├── hooks/            # useAuth, useLinearData, useTheme
│   ├── lib/              # Supabase client
│   ├── pages/            # Landing, Callback, SharedView, NotFound
│   ├── utils/            # Export helpers, avatar generation
│   └── types.ts          # Shared TypeScript types
├── supabase/
│   └── functions/        # Edge Functions (tracked in repo)
│       ├── linear-oauth-callback/   # OAuth token exchange
│       └── share-roadmap/           # Share link CRUD + data caching
├── netlify.toml          # Build + SPA redirect config
└── .env.example          # Environment template
```

---

## Environment Variables

| Variable | Description |
|---|---|
| `VITE_SUPABASE_URL` | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase public/anon key |
| `VITE_LINEAR_CLIENT_ID` | Linear OAuth app client ID |
| `VITE_LINEAR_REDIRECT_URI` | OAuth callback (`http://localhost:5173/callback` for dev) |
| `VITE_AUTH_MODE` | Optional (Supabase backend). `standard` (default, including when unset) uses email/password and Google; `keycloak` shows only Keycloak login. Rebuild after changing it. |

### Edge Function Secrets (set in Supabase dashboard)

| Secret | Description |
|---|---|
| `LINEAR_CLIENT_ID` | Same as above |
| `LINEAR_CLIENT_SECRET` | Linear OAuth app secret (never in frontend) |
| `LINEAR_REDIRECT_URI` | Production callback URL |

### Setup Steps

1. Copy `.env.example` to `.env` and fill in values
2. Create a Supabase project with `user_settings` and `shared_roadmaps` tables
3. Deploy Edge Functions from `supabase/functions/`
4. Register a [Linear OAuth app](https://linear.app/settings/api/applications) with your redirect URI
5. (Optional) Configure Google OAuth in Supabase dashboard
6. Apply the SQL files in `supabase/migrations/` (the latest, `009_create_non_work_days.sql`, adds the Days Off table, still named `non_work_days`; until it is applied the calendar stays empty)

### Optional Keycloak Login

When using the Supabase backend (`VITE_BACKEND=supabase`), leave `VITE_AUTH_MODE` unset or set it to `standard` to keep the original email/password, registration, and Google login flow. To use Keycloak instead:

1. Configure [Keycloak OAuth in Supabase](https://supabase.com/docs/guides/auth/social-login/auth-keycloak) with your realm issuer, confidential client ID, and client secret.
2. Allow `<SUPABASE_PUBLIC_URL>/auth/v1/callback` as the client's redirect URI in Keycloak, and `<APP_ORIGIN>/app` in Supabase's redirect allowlist.
3. Set `VITE_AUTH_MODE=keycloak` in your build environment (for example, `.env.production`) and rebuild the frontend. Vite reads this setting at build time, so restarting the web server alone does not apply changes.

In Keycloak mode, the login page offers only Keycloak. To enforce this policy at the API too, disable email/password and other unused providers in Supabase Auth. Allow OAuth user creation when users should be provisioned on their first Keycloak login. Keep the Keycloak client secret in Supabase Auth's server configuration; it does not belong in a `VITE_` variable. (Keycloak mode does not apply to the GCP backend, which relies on Google IAP for authentication.)

---

## Self-hosting on Google Cloud

GanttSmart can also run entirely on Google Cloud, without Supabase: one Cloud Run container serves the app and a small Node API (`server/`), Firestore stores Linear connections, planning history and the team's shared Days Off calendar, and Identity-Aware Proxy (IAP) restricts sign-in to one Google Workspace domain.

The backend is chosen at build time with `VITE_BACKEND`:

| Value | Behavior |
|---|---|
| `supabase` (default) | The setup described above: Supabase Auth, Edge Functions and Postgres |
| `gcp` | Talks to the same-origin API in `server/`; no Supabase variables are needed. Share links and the in-app login screen are off |

The container image (`Dockerfile`) builds with `VITE_BACKEND=gcp`, and `cloudbuild.yaml` redeploys it on every push to `main`. For the full step-by-step setup in Cloud Shell (project, Firestore, Linear OAuth app, load balancer, IAP, DNS and Cloud Build), see [docs/gcp-deployment.md](docs/gcp-deployment.md).

For local development in GCP mode, run `npm run dev:server` with `DEV_USER_EMAIL` and the other variables read by `server/src/config.ts` set, alongside `VITE_BACKEND=gcp npm run dev`.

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
