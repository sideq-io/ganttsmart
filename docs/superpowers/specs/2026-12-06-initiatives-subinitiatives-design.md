# Initiatives, Sub-Initiatives, Projects & Issues — Feature Spec & Implementation Guide

**Date:** 2026-12-06
**Milestone:** `Linear alignment & initiatives`
**Owner:** Andrew (Bluecore Energy)
**Anchor Issue:** `IT-164` (*Add Linear initiative/project directory queries, types, and schedule mutations*)
**Issues:** `IT-164`, `IT-185`, `IT-186`, `IT-187`, `IT-188` (Follow-ups: `IT-189`, `IT-190`, `IT-201`)
**Related Specs:**
- `docs/superpowers/specs/2026-11-12-cross-project-dependencies-design.md`
- `docs/superpowers/specs/2026-12-06-inline-editing-subtasks-holidays-design.md`

> **Post-ship implementation notes (`IT-207`, `IT-211`, `IT-214`, `IT-194`/`IT-195`):** `IT-207` later simplified GanttSmart to GCP-only and removed `StatsRow`, `ShareDialog`/`SharedView`, Plan vs Actual baselines, and the Supabase backend; `IT-211` updated `FolderBreadcrumb` to cascading `Initiative` / `None` / child dropdowns (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`, ancestor segment clicks); `IT-214` displays uppercased `project.slugId` (falling back to `'PROJ'`) and uppercased `initiative.slugId` (falling back to `'INIT'`); and `IT-194`/`IT-195` upgraded `DependencyArrows` to the model-driven v3 orthogonal arrow router.

---

## 1. Intent & Product Vision

GanttSmart currently operates on a single Linear `Project` at a time (`fetchProjects` / `fetchIssues` in `src/api/linear.ts`, flat project dropdown in `src/components/Header.tsx`, and `?project=<id>` deep linking). Workspaces that organize multi-year engineering and licensing programs using Linear **Initiatives** and **Sub-initiatives** (for example `BC15 Gen 1` / `I-7` with 45+ sub-initiatives and 250+ projects spanning 2026–2029) cannot navigate, visualize, or edit across those layers seamlessly.

This milestone unifies **Initiatives**, **Sub-initiatives**, **Projects**, **Milestones**, **Issues**, and **Sub-issues** into a single folder-navigable hierarchy where every level is first-class, draggable, and inline-editable in the Gantt grid and timeline.

### 1.1 Confirmed Product Decisions & Defaults

| Area | Decision / Default |
|---|---|
| **Navigation** | Single folder-style breadcrumb in `Header.tsx` (`GanttSmart / Initiative / Sub-initiative / Project`), with Workspace root and unassigned/all projects reachable inside the folder popover. |
| **Default expansion (`selected level - 1`)** | Every view opens with **direct children** of the selected node at `depth = 0`, and **grandchildren collapsed by default**: selecting a **Project** shows direct Issues (Sub-issues collapsed); selecting an **Initiative** or **Sub-initiative** shows direct Sub-initiatives and direct Projects (both collapsed). Under active row filters (`IT-190`), **Option A** applies: rows auto-expanded by matching **scheduled** descendants lock their chevron (`disabled` with tooltip) so matching hits stay revealed, while collapsed/unloaded Projects and Sub-initiatives—plus unexpanded rows whose matches are unscheduled-only—keep their chevrons collapsed and enabled (`userExpanded` rows stay expanded and unlocked). |
| **Editing & dragging** | Initiatives, Sub-initiatives, and Projects are draggable and inline-editable like Issues (`name`, `assignee`/`lead`/`owner`, `status`, `priority`, `start`, `due`/`targetDate`, `duration`), with `Ctrl+Z` Undo. Issues preserve workdays and skip assignee/company Days Off; Projects and Initiatives shift and measure `Duration` in **calendar days** (`"days"`). |
| **Initiative start dates** | Uses the same `**GanttSmart Schedule**` scheme as Issues (`start: YYYY-MM-DD` stored in `initiative.content`, paired with native `initiative.targetDate`). |
| **Dateless Initiatives / Sub-initiatives** | *(Proposed default)* When an Initiative/Sub-initiative has `targetDate: null` (and no explicit `startDate`), implicitly roll up `[minStart, maxEnd]` from descendant Projects/Sub-initiatives (`isStartImplicit` / `isDueImplicit`), falling into Unscheduled only when neither it nor any descendant has dates. |
| **Date resolutions** | Dragging or inline-editing a Project or Initiative date clears `startDateResolution` / `targetDateResolution` to `null` (exact day); Undo restores both date and prior resolution. |
| **Workspace root view** | *(Proposed default)* `Workspace` is both browsable in the folder menu and selectable (`?scope=workspace`) to view top-level Initiatives (collapsed) + standalone Projects; initial app load still restores the last selected Project/Initiative. |
| **Row ordering (`customOrder`)** | Persisted locally per scope in `localStorage` (`linear_custom_order_<scopeKey>`), matching issue reordering without overwriting Linear's `sortOrder`. |
| **Days Off snapping** | `snapTasksToDaysOff` snaps **Issues only** (not multi-month Projects or Initiatives). |
| **Canceled items** | `Canceled` Initiatives and Projects are filtered out alongside canceled/duplicate Issues (`isIgnoredIssueState`), consistent with existing schedule hygiene. |
| **Scale (50+ projects)** | Initial load fetches only the flat Initiative/Project directory + batched milestones; a Project's issues lazy-load on expand. |
| **Baselines & Sharing** | Issue baselines stay keyed by each issue's own `task.projectId` (preserving Plan vs Actual across Project and Initiative views; no baselines on Projects/Initiatives). Share links (`ShareDialog` / `share-roadmap`) remain **Project-only** in v1. |

---

## 2. Issue Breakdown (`Linear alignment & initiatives`)

| Issue | Title | Scope |
|---|---|---|
| **IT-164** | Add Linear initiative/project directory queries, types, and schedule mutations | `src/types.ts`, `src/api/linear.ts`, `src/api/linear.test.ts` |
| **IT-185** | Add folder-style breadcrumb switcher and initiative deep linking | `src/components/Header.tsx`, `src/components/FolderBreadcrumb.tsx`, `src/utils/projectDeepLink.ts`, `server/src/routes/linear.ts`, `src/backend/supabase/*` |
| **IT-186** | Support unified initiative/project tree, selected-level-minus-1 collapse, and lazy issue loading | `src/utils/workspaceTree.ts`, `src/hooks/useLinearData.ts`, `src/utils/tasks.ts`, `src/utils/projectGroups.ts`, `src/utils/dependencyArrows.ts` |
| **IT-187** | Make initiatives, sub-initiatives, and projects draggable and inline-editable like issues | `src/types.ts`, `src/api/linear.ts` (`updateIssuePriority`), `src/hooks/useLinearData.ts`, `src/App.tsx`, `src/utils/timelineZoom.ts`, `src/utils/date.ts` (`quarter` scale), `src/components/GanttChart.tsx`, `src/components/GanttRow.tsx`, `src/components/DetailPanel.tsx`, `src/components/detailPanelStore.ts`, `src/components/StatsRow.tsx`, `src/components/FilterBar.tsx`, `src/hooks/usePlanningHistory.ts` |
| **IT-188** | Optimize multi-year initiative rendering, add quarter zoom, and add initiative E2E tests | `src/utils/export.ts`, `src/components/GanttRow.tsx`, `src/components/GanttChart.tsx`, `e2e/initiatives-navigation.spec.ts`, `README.md` |
| **IT-189** | Lazy-load secondary panels and dialogs to keep main bundle under 500 kB | `src/AppRouter.tsx`, `src/App.tsx`, `src/pages/SharedView.tsx`, `src/components/Header.tsx`, `src/components/ErrorBoundary.tsx`, `src/components/detailPanelStore.ts`, `src/components/milestonePanelStore.ts` |
| **IT-190** | Polish initiative filtering, multi-year date widths, initial-load token recovery, and test coverage | `src/types.ts`, `src/components/GanttChart.tsx`, `src/components/GanttRow.tsx`, `src/utils/workspaceTree.ts`, `src/hooks/useLinearData.ts`, `src/utils/scheduleColumns.ts`, `src/utils/export.ts`, Vitest & Playwright specs |
| **IT-201** | Fix external milestone drawer edge cases, sync shipped spec wording, and close remaining test gaps | `src/components/GanttChart.tsx`, `src/hooks/useLinearData.ts`, `src/components/GanttChart.test.ts`, `src/hooks/useLinearData.test.ts`, `src/utils/workspaceTree.test.ts`, `docs/superpowers/specs/2026-12-06-initiatives-subinitiatives-design.md` |

---

## 3. Linear API & Data Architecture (`src/types.ts`, `src/api/linear.ts`)

### 3.1 Complexity-Safe GraphQL Fetching (Critical Constraint)

Linear enforces a **10,000 query complexity limit**. Fetching `initiatives(first: 50)` with nested `projects` and `subInitiatives` already exceeds 10,000 (`12,250` on this workspace). Therefore, **never nest `projects`, `subInitiatives`, or `projectMilestones` inside large paginated collection queries**.

Use three separate, complexity-safe query layers:

1. **Workspace Directory (initial load & manual sync — 2–3 paginated scalar queries):**
   - `fetchInitiatives(apiKey)`: paginates `initiatives(first: 100, after: $after)` selecting scalar fields + `parentInitiative { id }`, `owner { id name }`, `leadTeam { id }`.
   - `fetchProjectDirectory(apiKey)`: paginates `projects(first: 100, after: $after)` selecting scalar fields (`id`, `name`, `description`, `url`, `startDate`, `startDateResolution`, `targetDate`, `targetDateResolution`, `priority`, `completedAt`, `canceledAt`), `status { id name type }`, `lead { id name }`, `initiatives(first: 20) { nodes { id } }`.
   - `fetchProjectStatuses(apiKey)`: single query `projectStatuses(first: 100) { nodes { id name type position color } }` cached per session/token alongside `workflowStatesByTeam`.
2. **Scoped Project Milestones (batched — 25 projects/request):**
   - Reuse the existing `EXTERNAL_PROJECT_MILESTONES_QUERY` pattern (`projects(first: 25, filter: { id: { in: $ids } })`) for projects visible in the currently selected scope (expanded sub-initiatives or top-level projects).
3. **Lazy Project Issues (on Project expand, or immediate when opening a Project directly):**
   - Reuse `fetchIssues(apiKey, projectId)` (refactored as `fetchProjectIssues`) with `MAX_CONCURRENT = 4` rate-limiter slots already in `src/api/linear.ts`.

### 3.2 Initiative Schedule Storage (`content` + `targetDate`)

Verified against Linear's GraphQL schema:
- `Initiative` has `targetDate` (writable via `initiativeUpdate`), `startedAt` (read-only activation timestamp), `content` (Markdown overview), and `description` (255-char summary).
- `Initiative` does **not** have a native `startDate`, does **not** have `comments` (`CommentCreateInput` only accepts `issueId` or `initiativeUpdateId`), and `documentCreate` only accepts `projectId`, `issueId`, or `releaseId`.

**Read / Write scheme (mirroring Issues):**
- **Reading:**
  - Parse `**GanttSmart Schedule**\nstart: YYYY-MM-DD` (via existing `parseScheduleComment` / `parseStartDate` helpers) from `initiative.content`, falling back to `initiative.description`.
  - Read `targetDate` directly from `initiative.targetDate`.
- **Writing (`updateInitiativeSchedule`):**
  - `targetDate` changes write `initiativeUpdate(id, { targetDate, targetDateResolution: null })` (or restore prior `{ targetDate, targetDateResolution }` on Undo).
  - `startDate` changes read latest `initiative(id) { content description targetDate targetDateResolution }` inside `enqueueScheduleWrite`, upsert or strip the `**GanttSmart Schedule**\nstart: YYYY-MM-DD` block at the end of `initiative.content`, and call `initiativeUpdate(id, { content })`.
  - **Empty-content API quirk:** `InitiativeUpdateInput.content` ignores empty string `""` and `null` in Linear. If `content` contains *only* the schedule block and the user clears `startDate`, write `" "` (single space) or `<!-- ganttsmart:no-schedule -->` so the `start:` line is actually removed rather than silently ignored.
  - Validate `startDate <= targetDate` before persisting (consistent with `writeIssueSchedule`).

### 3.3 Project Mutations (`projectUpdate`)

- `updateProjectSchedule(apiKey, projectId, patch: { startDate?: string | null; startDateResolution?: DateResolution | null; targetDate?: string | null; targetDateResolution?: DateResolution | null })`:
  - Validates `startDate <= targetDate` when both are non-null.
  - Clears resolution to `null` on user drag/picker edits; restores exact prior `{ date, resolution }` on `Ctrl+Z` Undo.
- `updateProjectTitle(apiKey, projectId, name)`: `projectUpdate(id, { name })`.
- `updateProjectLead(apiKey, projectId, leadId: string | null)`: `projectUpdate(id, { leadId })`.
- `updateProjectStatus(apiKey, projectId, statusId: string)`: `projectUpdate(id, { statusId })`.
- `updateProjectPriority(apiKey, projectId, priority: number)`: `projectUpdate(id, { priority })`.

### 3.4 Initiative Mutations (`initiativeUpdate`)

- `updateInitiativeTitle(apiKey, initiativeId, name)`: `initiativeUpdate(id, { name })`.
- `updateInitiativeOwner(apiKey, initiativeId, ownerId: string | null)`: `initiativeUpdate(id, { ownerId })`.
- `updateInitiativeStatus(apiKey, initiativeId, status: InitiativeStatus)`: `initiativeUpdate(id, { status })` where status is `'Proposed' | 'Planned' | 'Active' | 'Completed' | 'Canceled'`.
- `updateInitiativePriority(apiKey, initiativeId, priority: number)`: `initiativeUpdate(id, { priority })`.

### 3.5 `"Open in GanttSmart"` External Links (`Add to Linear`)

Linear’s `EntityExternalLinkCreateInput` accepts either `projectId` or `initiativeId`.
- Generalize `fetchProjectExternalLinks` / `createProjectExternalLink` in `src/api/linear.ts` to take `{ kind: 'project' | 'initiative'; id: string }`:
  - Queries `project(id)` or `initiative(id)` for `{ url externalLinks { nodes { id label url archivedAt } } }`.
  - Creates `{ projectId, url, label }` or `{ initiativeId, url, label }` pointing to `${origin}/app?project=<id>` or `${origin}/app?initiative=<id>`.

### 3.6 Shared Types (`src/types.ts`)

```ts
export type ScopeKind = 'workspace' | 'initiative' | 'project';

export interface ActiveScope {
  kind: ScopeKind;
  /** Initiative UUID or Project UUID; empty string when kind === 'workspace' */
  id: string;
}

export type DateResolution = 'month' | 'quarter' | 'halfYear' | 'year';

export type InitiativeStatus = 'Proposed' | 'Planned' | 'Active' | 'Completed' | 'Canceled';
export type InitiativeHealth = 'onTrack' | 'atRisk' | 'offTrack';

export interface InitiativeNode {
  id: string;
  slugId?: string | null;
  name: string;
  description: string;
  content: string;
  url: string;
  status: InitiativeStatus;
  statusType: string; // normalized: 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled'
  health: InitiativeHealth | null;
  priorityVal: number;
  priority: string;
  ownerName: string;
  ownerId: string | null;
  startDate: string | null;
  targetDate: string | null;
  targetDateResolution: DateResolution | null;
  parentInitiativeId: string | null;
  completedAt?: string;
}

export interface ProjectNode {
  id: string;
  name: string;
  description: string;
  url: string;
  startDate: string | null;
  startDateResolution: DateResolution | null;
  targetDate: string | null;
  targetDateResolution: DateResolution | null;
  status: string;
  statusId: string;
  statusType: string;
  priorityVal: number;
  priority: string;
  leadName: string;
  leadId: string | null;
  initiativeIds: string[];
  milestones: Milestone[];
  completedAt?: string;
}

export type RowKind = 'initiative' | 'project' | 'issue';

export interface GanttRowItem {
  /** Path-qualified UI key so shared projects under two sub-initiatives never collide */
  rowKey: string;
  kind: RowKind;
  /** Display ID: uppercased slugId (or 'INIT') for initiatives, uppercased slugId (or 'PROJ') for projects, 'ENG-123' for issues */
  id: string;
  /** Underlying Linear UUID (for mutations & normalized lookups) */
  uuid: string;
  title: string;
  description: string;
  startDate: string | null;
  due: string;
  isStartImplicit?: boolean;
  isDueImplicit?: boolean;
  isUnscheduled?: boolean;
  status: string;
  statusType: string;
  statusId?: string;
  health?: InitiativeHealth | null;
  priorityVal: number;
  priority: string;
  assignee: string;
  assigneeId: string | null;
  url: string;
  depth: number;
  childCount: number;
  isExpandable: boolean;
  isExpanded: boolean;
  /** True when active row filters forced this row open due to matching scheduled descendants (IT-190) */
  isAutoExpanded?: boolean;
  isLoadingChildren?: boolean;
  /** Non-null on issue rows; empty on initiative/project rows */
  teamId: string;
  projectId: string | null;
  projectName: string | null;
  milestones?: Milestone[];
  blocks: string[];
  blockedBy: string[];
  progress: number;
  totalChildren: number;
  completedChildren: number;
  completedAt?: string;
  isExternal?: boolean;
  isUnscheduledExternal?: boolean;
}
```

---

## 4. Folder-Style Breadcrumb Navigation & Deep Linking

### 4.1 `Header.tsx` & `FolderBreadcrumb.tsx`

Replace the single flat `CustomDropdown` (`variant="breadcrumb"`) with a **folder-style breadcrumb**:

```
[Logo] GanttSmart  /  [Workspace]  /  [BC15 Gen 1]  /  [Operations software ▾]
```

- **Path calculation:** Given `activeScope`, walk `parentInitiativeId` (or for a Project, its primary/navigated Initiative path tracked in navigation state, falling back to `project.initiativeIds[0]`) to produce the ancestor breadcrumb segments.
- **Ancestor segment click:** Navigates directly to that parent Initiative (or `Workspace` root).
- **Terminal folder popover (clickable trigger on the current segment):**
  - Shows current folder header + `↑ Up to <Parent>` button.
  - Lists **direct child Sub-initiatives** (folder icon, health dot, child count; clicking the row selects it as the active Gantt scope, while a right `>` drill button browses inside that folder without leaving the popover).
  - Lists **direct child Projects** (project icon, date summary).
  - At **Workspace Root**, shows two clean sections: **Initiatives** (top-level only) and **Standalone / All Projects** so projects with no initiative remain 1 click away.
  - **Instant workspace search:** Typing in the popover search input searches across *all* Initiatives, Sub-initiatives, and Projects in the workspace, displaying each hit with its full breadcrumb path (`BC15 Gen 1 / Operations software / Ops - MVP`).
  - Full keyboard accessibility in the dropdown (`ArrowUp`/`ArrowDown`, `Enter` to open, `Escape` to close and restore focus, `Tab` closes on blur; clicking ancestor segments navigates up).

### 4.2 Deep Linking & OAuth Round-Trip (`src/utils/projectDeepLink.ts`, `server/src/routes/linear.ts`)

- Support URL query params:
  - `?project=<id>` (existing behavior preserved 100%)
  - `?initiative=<id>` (selects Initiative/Sub-initiative by UUID, slugId, or case-insensitive name)
  - `?scope=workspace` (optional Workspace root)
- **OAuth redirect parity across both backends:** Currently both GCP (`server/src/routes/linear.ts` via `PROJECT_COOKIE`) and Supabase (`src/backend/supabase/LinearConnectSupabase.ts`, `src/backend/supabase/useSupabaseAuth.ts`, `src/pages/Callback.tsx` via `OAUTH_PROJECT_STORAGE_KEY`) only preserve `?project=`. Extend both flows to preserve `?initiative=` and `?scope=workspace` across Linear OAuth and Supabase/Keycloak sign-in redirects (while keeping existing `OAUTH_PROJECT_STORAGE_KEY` exports backwards-compatible).
- Persist last selected scope in `localStorage` (`linear_selected_scope` JSON `{ kind, id }`, falling back to `linear_selected_project` if present).

---

## 5. Unified Tree, `"Selected Level - 1"` Collapse & Lazy Loading

### 5.1 Workspace Tree Builder (`src/utils/workspaceTree.ts`)

Given `(activeScope, initiativesById, projectsById, tasksByProjectId, expandedRowKeys, customOrder, filters)`:

1. **Direct Children of `activeScope` (`depth = 0`):**
   - `kind === 'project'`: direct top-level Issues of that project (`!parentId` or parent not in project).
   - `kind === 'initiative'`: direct child Sub-initiatives (`parentInitiativeId === activeScope.id`) + directly linked Projects (`project.initiativeIds.includes(activeScope.id)`), ordered by `customOrder` (default: Initiatives first, then Projects, sorted alphabetically or by priority/targetDate).
   - `kind === 'workspace'`: top-level Initiatives (`!parentInitiativeId`) + standalone Projects (`initiativeIds.length === 0`).
2. **`selected level - 1` Default Collapse:**
   - Maintain `expandedRowKeys: Set<string>` initialized **empty** on scope change.
   - Any expandable node (`Sub-initiative` with child initiatives/projects, `Project` as an expandable container, or `Issue` with `totalChildren > 0` / sub-issues) starts **collapsed** (`isExpanded = false`).
   - Clicking a node's chevron toggles its `rowKey` in `expandedRowKeys`.
   - When `hasActiveRowFilters(filters)` is true (search, assignee, or status filter active), all loaded descendants auto-reveal so filters never hide matching rows:
     - **Filter chevron locking (Option A, `IT-190`):**
       - `workspaceTree.ts` sets `isAutoExpanded: true` only when active filters force a row open due to matching **scheduled** descendants (`issueRows.length > 0` on `project`, `childScheduled.length > 0` on `initiative`, `childCount > 0` on `issue`).
       - Unscheduled-only matches keep the same `|| expanded` user-override rule on both kinds: `project` rows keep `hasMatchingIssues` for `matched` visibility, with `effectiveExpanded = issueRows.length > 0 || expandedRowKeys.has(rowKey)` and `isAutoExpanded = issueRows.length > 0`; `initiative` rows still branch on `anyChildMatched || userExpanded` so matched unscheduled descendants are never dropped from `UnscheduledList`, while reporting `isExpanded = childScheduled.length > 0 || userExpanded` and `isAutoExpanded = childScheduled.length > 0`. Thus an unexpanded container matching only via unscheduled items stays collapsed (`isExpanded: false`, `isAutoExpanded: false`), while a user-expanded container stays open and unlocked (`isExpanded: true`, `isAutoExpanded: false`).
       - `GanttChart.tsx` passes `toggleLocked={ignoreCollapsed && (row.isAutoExpanded ?? row.kind === 'issue')}` to `GanttRow` (`sameRowContent` compares `a.isAutoExpanded === b.isAutoExpanded`), disabling chevrons on auto-expanded containers (`"Matching items stay expanded while filtering"` on Projects/Initiatives; `"Sub-issues stay expanded while filtering"` on Issues) while keeping collapsed/unloaded Projects and Sub-initiatives clickable so users can still expand and lazy-load them while filtering.
3. **Implicit Span Rollup for Dateless Initiatives/Sub-initiatives:**
   - When an `InitiativeNode` lacks `startDate` or `targetDate`, walk its descendant `Sub-initiatives` and `Projects` in memory (`computeDescendantDateSpan`):
     - `effectiveStart = initiative.startDate ?? minDescendantStart` (`isStartImplicit = !initiative.startDate`)
     - `effectiveTarget = initiative.targetDate ?? maxDescendantTarget` (`isDueImplicit = !initiative.targetDate`)
   - If neither the Initiative nor any descendant has dates, classify it as `isUnscheduled: true` (placed in the Unscheduled section with inline date pickers to schedule it).
4. **Many-to-Many Project Membership:**
   - Path-qualified `rowKey` (`${parentRowKey}/${project.id}`) keeps duplicate visual placements distinct in React's tree and `expandedRowKeys`, while `uuid` maps every edit/drag back to the single canonical `ProjectNode`.

### 5.2 Lazy Issue Loading & Polling (`src/hooks/useLinearData.ts`)

- **Cache:** `tasksByProjectId: Map<string, { tasks: Task[]; unscheduledTasks: Task[]; externalTasks: Task[]; externalUnscheduledTasks: Task[]; fetchedAt: number }>`.
- **On `toggleExpanded(rowKey)` for a `project` row:**
  1. Add `rowKey` to `expandedRowKeys`.
  2. If `!tasksByProjectId.has(projectId)` and not already loading, add `projectId` to `loadingProjectIds` and call `fetchProjectIssues(token, projectId)` (also fetching workflow states for any newly discovered `teamId`s).
  3. Keep `tasksByProjectId` cached across breadcrumb navigation within the session so moving between an Initiative and an already-expanded Project is instant.
- **On `activeScope.kind === 'project'`:**
  - Load `fetchProjectIssues` immediately on scope select (zero extra delay compared to current behavior).
- **Primary vs. External Tasks in Initiative Views:**
  - Let `memberProjectIds` be the set of all descendant Project IDs under `activeScope`.
  - Any issue whose `projectId` is in `memberProjectIds` is **primary (always editable)**, never marked `isExternal`.
  - Dependencies between two member projects render as native cross-project arrows (purple dashed when crossing projects, or rolled up when either project is collapsed).
  - Dependencies pointing to issues *outside* `memberProjectIds` go into `externalTasks` (ghost rows controlled by the existing `Cross-project` and `Edit external` toggles).
- **30-second Polling (`silentRefresh`):**
  - Skipped if `pendingMutations.current > 0`.
  - Refreshes directory metadata + milestones for the active scope + issues only for `expandedProjectIds` (or `activeScope.id` if Project scope).
- **Search / Filter Banner for Unloaded Projects:**
  - When `hasActiveRowFilters(filters)` is active in an Initiative/Workspace view with unloaded descendant projects, display a compact inline action in `FilterBar` / empty state: `"Load all N projects to search issues"` (batch-fetching with `MAX_CONCURRENT = 4` on click).
- **Initial-Load Token Recovery (`IT-190`):**
  - Replace one-shot `initialLoadDone` gating with `initialLoadAttemptedTokenRef` + shared `isUnresolvedInitialScope(...)` helper (matching `refresh()`), auto-retrying via `refresh()` (capped at 3 token-driven retries) if `linearToken` rotates in place after a failed initial load, with a `hasResolvedInitialScopeRef` first-wins guard in `applyInitialScopeFromDirectory` so a resolved scope is never overwritten.

### 5.3 Multi-Level Rolled-Up Dependency Arrows & Project Grouping Coexistence (`src/utils/dependencyArrows.ts`, `src/components/GanttChart.tsx`)

- **Project vs. Initiative view grouping:**
  - When `activeScope.kind === 'project'` with `externalTasks`, preserve the existing `isGroupedByProject` behavior (`buildProjectGroups` for primary project + external dependency ghost groups).
  - When `activeScope.kind === 'initiative' | 'workspace'`, member projects render inside the unified initiative tree as primary editable rows, while external dependencies pointing *outside* the active scope render in external ghost groups below (respecting `Cross-project` and `Edit external`).
- **Generalize `hiddenInto: Map<string, string>`:**
  - For any loaded issue `task` hidden under a collapsed parent Issue, collapsed Project, or collapsed Sub-initiative, map `task.id -> outermostVisibleAncestorBarId`.
  - Each `GanttRow` bar sets `data-task-bar={row.kind === 'issue' ? row.id : row.rowKey}` (using stable `projectBarId` / `initiativeBarId` or `rowKey`), allowing `resolveDependencyEdges` and `DependencyArrows` to route arrows cleanly to collapsed Project and Initiative bars with zero routing algorithm changes.
  - *(Note: When an Initiative/Project appears multiple times due to many-to-many project sharing, map to the first visible ancestor or resolve per `rowKey`.)*

---

## 6. Editable `GanttRow`, `DetailPanel`, `StatsRow` & History

### 6.1 Unified `GanttRow` & Unscheduled Drawer (`src/components/GanttRow.tsx`, `src/components/GanttChart.tsx`)

`GanttRow` accepts `GanttRowItem` (with `kind: 'initiative' | 'project' | 'issue'`):

- **Visual styling, column headers & hierarchy:**
  - `depth` indentation uses `computeTaskIndent(depth, { isNarrow, colWidth })` with expand/collapse chevron on all expandable rows (`isExpandable`).
  - `ID` column shows `ENG-123` for issues, uppercased `project.slugId` (falling back to `'PROJ'`) for projects, and uppercased `initiative.slugId` (falling back to `'INIT'`, with optional `health` dot) for initiatives.
  - Contextually label the `'task'` column header in `GanttChart.tsx` (`"Issue"` when `activeScope.kind === 'project'`, `"Item"` or `"Name"` in Initiative/Workspace views) while keeping `'task'` as the persisted `ColumnKey`.
  - Project/Initiative rows get a subtle header-tinted row background (`bg-bg-header/50`) so structural containers remain visually distinct from leaf Issues without breaking column alignment.
- **Schedule state normalization (`src/utils/scheduleState.ts`):**
  - Map `ProjectStatus.type === 'planned'` → `'unstarted'`, and `InitiativeStatus` (`Proposed` → `'backlog'`, `Planned` → `'unstarted'`, `Active` → `'started'`, `Completed` → `'completed'`, `Canceled` → `'canceled'`) so bar colors work identically across all three levels.
- **Multi-year date labels:**
  - Today `GanttRow` bar-drag previews (`barLabel`) use `month + day` without the year (`"Mar 1 → May 31"`). When the chart or dragged range spans multiple calendar years (or falls outside the current year), format with the year (`"Mar 1, 2027 → May 31, 2027"` or compact `'27`).
- **Milestones on Project rows:**
  - When `row.kind === 'project'` (and not viewing a single Project where the pinned `Milestones` row is used), render `classifyMilestones(...)` diamond markers right on the Project row’s timeline track using the existing `renderMilestoneDiamonds` + `assignMilestoneLanes` helpers!
- **Unscheduled drawer (`UnscheduledList` in `GanttChart.tsx`):**
  - Generalize `UnscheduledList` / `UnscheduledRow` to render unscheduled Initiatives and Projects (those with no explicit dates and no dated descendants) alongside unscheduled Issues (including undated issues of loaded projects in Initiative/Workspace scopes), wiring `Schedule` to `updateInitiativeSchedule` / `updateProjectSchedule`.
  - Drawer filtering does not mutate `issuesByMilestone` (milestone progress always reflects all assigned issues). Under active filters (`IT-190`, `IT-201`), unfiltered `allUnscheduledTasks` and the UUID-deduped unfiltered union `(milestoneTasks ?? tasks) ∪ externalTasksForViolations` feed `buildUnscheduledProjectGroups` before filtering each group's `unscheduledTasks` and pruning empty groups (`unscheduledTasks.length === 0 && unscheduledMilestones.length === 0`), and when a single external group remains ungrouped (`unscheduledProjectGroups.length === 1`), the ungrouped drawer renders its `unscheduledMilestones` (keeping both milestones and tasks read-only unless `allowExternalEdits` is enabled).
- **Drag & drop + inline cell editing:**
  - **Bar drags (left / right / whole bar):**
    - `'issue'`: `updateIssueStartDate` / `updateIssueDueDate` / `updateIssueSchedule` (whole-bar moves preserve workdays and skip company/assignee `Days Off`).
    - `'project'`: `updateProjectSchedule` (`startDate` / `targetDate`, clearing resolutions to `null`; whole-bar moves shift by calendar days).
    - `'initiative'`: `updateInitiativeSchedule` (writes `start:` in `content` and/or `targetDate` via `initiativeUpdate`, clearing `targetDateResolution` to `null`; whole-bar moves shift by calendar days).
  - **Inline Title (`task` cell):** Calls `renameIssue` / `renameProject` / `renameInitiative`.
  - **Inline Assignee (`assignee` cell):**
    - `'issue'`: `loadAssignableUsers(row.teamId)` → `updateIssueAssignee`.
    - `'project'`: `loadAssignableUsers('')` (workspace users) → `updateProjectLead`.
    - `'initiative'`: `loadAssignableUsers('')` (workspace users) → `updateInitiativeOwner`.
  - **Inline Status (`status` cell):**
    - `'issue'`: `loadWorkflowStates(row.teamId)` → `updateIssueState`.
    - `'project'`: workspace `projectStatuses` → `updateProjectStatus`.
    - `'initiative'`: fixed `InitiativeStatus` options (`Proposed`, `Planned`, `Active`, `Completed`, `Canceled`) → `updateInitiativeStatus`.
  - **Inline Priority (`priority` cell):** Enabled across all three row kinds via `CellMenu` (`updateIssuePriority` / `updateProjectPriority` / `updateInitiativePriority`).
  - **Inline Start / Due / Duration:** Reuses `SingleDatePicker`, `DueDatePicker`, and numeric `Nd` editor, routing saves to the node's schedule mutator. `'issue'` rows compute and edit `Nd` in workdays (`addWorkdaysInclusive`); `'project'` and `'initiative'` rows compute and edit `Nd` in **calendar days** (`addDays(start, n - 1)`).
  - **Dependency cells (`blockedBy` / `blocks`) & bar connection dots:** Enabled for `'issue'` rows only (`kind === 'issue' && !isExternalReadOnly && !row.isExternal`); hidden / `—` on `'project'` and `'initiative'` rows since Linear relations exist only between issues (`data-non-issue-bar="true"` excludes non-issue bars from arrow drop targets).
- **Undo (`Ctrl+Z`):** `mutateNodeField` mirrors `mutateTaskField` with optimistic apply, rollback, and `UndoCommand` support across all three kinds.

### 6.2 `DetailPanel.tsx` & `detailPanelStore.ts`

Extend `detailPanelStore` to hold a `DetailPanelItem` (`{ kind: 'initiative'; data: InitiativeNode } | { kind: 'project'; data: ProjectNode } | { kind: 'issue'; data: Task }`). Project and Initiative drawers remain read-only metadata views in v1 (editing happens inline in the schedule table and on timeline bars):
- **Issue:** Unchanged.
- **Project:** Shows Lead, Status, Priority, Start & Target dates (noting resolution if non-exact), loaded Issue Progress (`X of Y completed`), Milestones list (clicking opens `MilestonePanel` with the project's matching issues), description, **"Open in Linear"**, and **"Open Project"** (drills `activeScope` into that Project).
- **Initiative:** Shows Owner, Status, Health badge (`On track` / `At risk` / `Off track`), Priority, Start & Target dates, child Sub-initiative / Project rollup summary (`X of Y completed`), Markdown content (with `**GanttSmart Schedule**` block stripped cleanly from display), **"Open in Linear"**, and **"Open Initiative"** (drills `activeScope` into that Initiative).

### 6.3 `StatsRow.tsx`, `usePlanningHistory.ts` & `ShareDialog.tsx`

- **`StatsRow.tsx`:** Compute `Active`, `In Progress`, `Completed`, `Total Span`, and `Unscheduled` across the visible primary items in the active scope, deduplicated by `kind:uuid` so multi-parent projects appearing under multiple initiatives are never double-counted.
- **`usePlanningHistory.ts`:**
  - Only sync baselines and log changes for `kind === 'issue'` rows.
  - Lazily load DB baselines per project (`Promise.allSettled`) **only for projects that have loaded tasks** (never firing N upfront requests across 50+ unloaded member projects), keyed by **`task.projectId`** and merging results post-await so concurrent lazy loads never clobber each other.
  - Skip creating baselines for `kind === 'project'` and `kind === 'initiative'` rows.
- **`ShareDialog.tsx` / `Header.tsx`:** Keep Share button enabled when `activeScope.kind === 'project'` and disabled with tooltip `"Sharing is available at the project level"` when viewing an Initiative or Workspace root.

---

## 7. Multi-Year Performance, Zoom & Export Safety

Because real initiatives like `BC15 Gen 1` span **2026–2029 (~1,200+ days)** across **50–250+ projects**, four targeted safeguards and optimizations are included in this milestone:

1. **Eliminate Per-Row `bgCells` DOM Explosion (`src/components/GanttRow.tsx`, `src/components/GanttChart.tsx`):**
   - Today every `GanttRow` renders `bgCells.map(...)` (`1,200+` `<div>`s per row = 60,000+ DOM nodes on a 50-row 3-year view).
   - At `'day'` and `'week'` scales (uniform cell width), replace `bgCells.map` vertical gridlines with CSS `repeating-linear-gradient(to right, ...)`.
   - At `'month'` and `'quarter'` scales (where 28–31d months and 90–92d quarters have variable pixel widths so fixed-period CSS gradients would drift), render a **single shared gridline backdrop** once behind the timeline table instead of repeating `bgCells` DOM nodes per row.
   - Per-row overlays then render **only** for weekends (at `'day'` scale), today highlight, and `daysOff` non-work spans.
2. **Add `'quarter'` Time Scale & Per-Scope-Kind Zoom (`src/types.ts`, `src/utils/timelineZoom.ts`, `src/utils/date.ts`, `src/components/GanttChart.tsx`):**
   - Extend `TimeScale = 'day' | 'week' | 'month' | 'quarter'`.
   - Lower `MIN_DAY_WIDTH` from `2` to `0.5` (and add `MONTH_SCALE_MIN_WIDTH = 2`), switching to `'quarter'` headers (`Q1`–`Q4` under `YYYY` top header) when `dayWidth < 2`, so a 3–4 year roadmap fits comfortably in one viewport.
   - Update `buildTimeCells` in `src/utils/date.ts` to advance `+3 months` for `'quarter'`, and snap `chartStart` / `totalDays` in `GanttChart.tsx` to quarter boundaries (`month = Math.floor(m / 3) * 3, day = 1`).
   - Persist zoom independently per scope kind (`gantt_day_width_project` vs `gantt_day_width_initiative`) so opening an Initiative doesn't inherit a `day`-scale zoom from a 2-week Project (and vice versa).
3. **PNG/PDF Export Canvas & jsPDF Safety (`src/utils/export.ts`):**
   - Browsers cap `<canvas>` dimensions (`MAX_CANVAS_DIM = 16_384` and area `MAX_CANVAS_AREA = 16_384 * 4_096`). `computeExportPixelRatio` clamps `pixelRatio` dynamically between `0.5` and `2` before throwing, and surfaces dimension-specific guidance (`too wide`, `too tall`, or `too large`) only when `0.5` still exceeds bounds.
   - jsPDF caps page dimensions at `14,400pt` (`MAX_PDF_PX = 10_800` at 96/72 pt/px). `computePdfPageSize` scales wide/tall PDF pages and `addImage` dimensions proportionally to fit within `10,800px` so multi-year PDFs are never cropped.
4. **Memoization, Bundle Splitting & Windowing Readiness (`src/components/GanttRow.tsx`, `src/components/GanttChart.tsx`, `src/AppRouter.tsx`):**
   - Wrap `GanttRow` in `React.memo` with structural `areGanttRowPropsEqual` comparison and pass stable memoized props (`EMPTY_TASKS`, `ganttTasks`, `useCallback` handlers, precomputed `taskByIdMap`) so expand/collapse of one row only re-renders affected rows.
   - Code-splitting (`IT-189`): lazy-load `App` in `src/AppRouter.tsx` (with a guarded module-scope preload when `pathname.startsWith('/app')`) so `/` marketing and `/share/:token` visitors skip `App` and Linear data hooks (on GCP where `marketingPages` is false, `/` redirects to `/app`), keeping the root entry chunk tiny (~17 kB). Also lazy-load `DetailPanel`, `MilestonePanel` (in both `App.tsx` and `SharedView.tsx`), `DaysOffDialog`, and `FeedbackDialog` via unconditional `<Suspense fallback={null}>` wrapped in a local `<ErrorBoundary fallback={null}>` (updating `ErrorBoundary.tsx:30` from `if (this.props.fallback)` to `if (this.props.fallback !== undefined)`), with host-gated last-write-wins pending-open buffering in `detailPanelStore.ts` and `milestonePanelStore.ts`. Vertical row windowing for >250 simultaneously expanded rows remains an optional future optimization.

---

## 8. Documentation & Verification Plan

### 8.1 Documentation Updates
- Spec committed at `docs/superpowers/specs/2026-12-06-initiatives-subinitiatives-design.md`.
- Update `README.md` (breadcrumb folder navigation, Initiative/Project inline editing, `Add to Linear` for Initiatives, `quarter` zoom).
- Add a cross-reference note in `docs/superpowers/specs/2026-11-12-cross-project-dependencies-design.md` clarifying how member projects in an Initiative view are primary rather than `isExternal`.

### 8.2 Unit & Component Tests (Vitest)
- `src/api/linear.test.ts`: Complexity-safe pagination for `fetchInitiatives` / `fetchProjectDirectory`, `projectMilestones` batching, `initiative.content` schedule parsing/writing/clearing (including the non-empty-string Linear quirk), `projectUpdate` / `initiativeUpdate` mutations (resolution clearing), and `entityExternalLinkCreate({ initiativeId })`.
- `src/utils/workspaceTree.test.ts`: Multi-level hierarchy assembly, `selected level - 1` default collapse, `hasActiveRowFilters` auto-reveal, Option A `isAutoExpanded` (including unscheduled-only matches staying collapsed/unlocked, `IT-190`), `mapDescendantsToAnchor` on collapsed unscheduled-only initiatives (`IT-201`), many-to-many shared project `rowKey` uniqueness, implicit descendant date rollup for `targetDate: null` initiatives, and multi-level `hiddenInto` arrow roll-ups.
- `src/utils/projectDeepLink.test.ts` & `server/test/app.linear.test.ts`: `?initiative=`, `?project=`, `?scope=workspace` parsing, resolution, and OAuth redirect round-trip preservation across both Supabase (`LinearConnectSupabase.ts`, `Callback.tsx`, `useSupabaseAuth.ts`) and GCP (`server/src/routes/linear.ts`).
- `src/utils/timelineZoom.test.ts`, `src/utils/date.test.ts`, `src/utils/dateQuarter.test.ts`, `src/utils/export.test.ts`, & `src/utils/exportCanvas.test.ts`: `'quarter'` time scale derivation, `MIN_DAY_WIDTH = 0.5` clamp, `buildTimeCells(..., 'quarter')`, and `pixelRatio` / `MAX_CANVAS_AREA` / `MAX_PDF_PX` safety in `export.ts`.
- `src/hooks/useLinearData.test.ts`: Lazy project issue loading on expand, session `tasksByProjectId` cache, `Undo` for Project and Initiative edits (restoring date resolutions), multi-project `usePlanningHistory` baseline keying, and `initialLoadAttemptedTokenRef` + `isUnresolvedInitialScope` token-refresh recovery + concurrent first-wins guard (`IT-190`, `IT-201`).
- `src/components/FolderBreadcrumb.test.tsx`: Breadcrumb path display, `Up` / drill-in navigation, workspace search across nested paths, and keyboard navigation.
- `src/components/GanttChart.test.ts`, `src/components/GanttRow.test.ts`, `src/components/DetailPanel.test.tsx`, `ErrorBoundary`, & store tests: Project/Initiative inline editing, Project row milestone diamonds, CSS grid background rendering (no per-day `bgCells` DOM bloat), Initiative/Project detail drawers, Option A chevron locking + unscheduled group filtering + App-shaped external milestone classification & single ungrouped external milestone rendering (`IT-190`, `IT-201`), `ErrorBoundary` `fallback={null}`, and host-gated pending-open buffering in `detailPanelStore` / `milestonePanelStore` (`IT-189`).

### 8.3 End-to-End Tests (Playwright)
- `e2e/helpers/mockLinear.ts`: Add handlers for `initiatives`, `projectStatuses`, `projectUpdate`, `initiativeUpdate`, and `entityExternalLinkCreate` (`initiativeId`), plus a multi-initiative/50-project fixture helper.
- `e2e/dependencies-subtasks.spec.ts`: Update existing `mockSubtaskProject` expectations for default-collapsed sub-issues (`selected level - 1`) and verify expanding parent rows reveals sub-issues and arrows.
- `e2e/initiatives-navigation.spec.ts` (new):
  - Folder breadcrumb drill-down (`Workspace -> Initiative -> Sub-initiative -> Project`) and `?initiative=` deep linking.
  - Opening a 50+ project Initiative (collapsed by default, zero upfront issue requests), expanding a Project row to lazy-load its issues, and verifying sub-issues remain collapsed until expanded.
  - Dragging Project and Initiative bars + inline editing Title/Status/Owner/Lead with `Ctrl+Z` Undo.
  - Cross-project dependency arrows rolling up onto collapsed Project and Sub-initiative bars.
  - Active filter Option A behavior (`IT-190`): auto-expanded containers lock chevrons while unloaded project chevrons remain clickable to lazy-load.
