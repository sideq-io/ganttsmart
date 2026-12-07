# Inline Editing, Subtasks, and Holidays — Feature Spec & Implementation Guide

**Date:** 2026-12-06
**Milestone:** `Inline editing, subtasks, and holidays` (`P-IT-68`)
**Owner:** Andrew (Bluecore Energy)
**Issues:** Foundation (`IT-86`, `IT-92`, `IT-104`, `IT-107`, `IT-108`, `IT-113`) · Remaining (`IT-173`, `IT-174`, `IT-176`, `IT-177`, `IT-179`, `IT-180`, `IT-181`, `IT-182`, `IT-183`, `IT-184`)
**Related (Tracked Separately):** `IT-178` (*Include dependency relations in Shared Roadmap snapshots*, under `Shared roadmap parity`)

> **Post-ship notes (`IT-207`, `IT-194`/`IT-195`):** `IT-207` later simplified GanttSmart to GCP-only and removed `SharedView` and the Supabase backend; `IT-194`/`IT-195` upgraded `DependencyArrows` to the model-driven v3 orthogonal arrow router with Treap interval packing and obstacle avoidance.

---

## 1. Intent & Milestone Scope

The `Inline editing, subtasks, and holidays` milestone transforms GanttSmart from a visual read-mostly timeline into a fast, keyboard-accessible schedule editor where coordinators can adjust titles, workflow states, assignees, start/due dates, workday durations, non-work calendars, subtask hierarchies, and issue dependencies without leaving the schedule grid or timeline.

### 1.1 Shipped Foundation Issues

| Issue | Title | Summary of Shipped Capability |
|---|---|---|
| **IT-86** | Can't cycle status bubble | Restored clickable workflow state cycling on the status dot (`data-status-bubble`) in `GanttRow`. |
| **IT-92** | Only count work days as a part of duration | Added workday-preserving bar moves (`moveTaskDatesPreservingWorkdays`, `countWorkdaysInclusive`, `addWorkdaysInclusive`, `snapToWorkday`) skipping weekends in `src/utils/date.ts`. |
| **IT-104** | Group subtasks under their parent task with expand/collapse rows | Fetched `parent { identifier }` in Linear queries, grouped subtasks nested under parents with indentation, persisted expand/collapse state, and rolled up/handled dependency arrows on collapsed subtrees. |
| **IT-107** | Edit due date inline from the Due date column | Added `DueDatePicker` / `SingleDatePicker` popover in the `Due` cell (`data-due-cell`) supporting explicit and implicit (`~date`) due dates with `Undo` and read-only guards. |
| **IT-108** | Edit issue status, assignee, and name inline from schedule table cells | Replaced static cells with inline title editing (`<input>`), `CellMenu` dropdowns for workflow **Status** and **Assignee** (lazy team state/user loading, `AnchoredPopover`, keyboard navigation, optimistic updates with rollback/undo). |
| **IT-113** | Support custom non-work days (holidays, shutdowns, and vacations) | Added company-wide closures and per-assignee PTO (`NonWorkDayRange`, `WorkCalendar`), timeline shading (`nonwork-company` / `nonwork-person`), workday exclusion, and backend storage (Firestore on GCP, `non_work_days` table on Supabase). |

### 1.2 New & Remaining Issues

| Issue | Title | Area |
|---|---|---|
| **IT-173** | Add duration column | Schedule column, workday math optimization, inline numeric duration editor |
| **IT-174** | Make it easier to add dependencies | Bi-directional bar connection dots + `Blocked by` / `Blocks` columns + cross-project lookup |
| **IT-176** | Prevent narrow-bar floating labels from overlapping the right dependency dot | `GanttRow` narrow-bar floating label offset & hover shift |
| **IT-177** | Use `d` instead of `wd` for workday duration in bar-drag labels | Consistent `d` unit abbreviation across Duration column and bar-drag preview |
| **IT-179** | Cancel dependency arrow drag when pressing `Escape` | Capture-phase `Escape` cancellation in `GanttChart` `handleConnectStart` |
| **IT-180** | Allow setting a missing Start date when clicking `—` in the Duration column | `SingleDatePicker` with `cellAttr="duration"` and focus handoff via `pendingDurationFocusRef` |
| **IT-181** | Support adding multiple comma- or space-separated issue IDs in the dependency popover | Batch token parsing, `Promise.allSettled` creation, partial-failure retention, single batch Undo |
| **IT-182** | Note hidden cross-project rows in toast when Cross-project is toggled off | `(cross-project rows hidden)` toast suffix via `showExternalRef` |
| **IT-183** | Highlight violated blocker IDs in the `Blocked by` column and popover | `text-high` amber highlighting on `depViolation` IDs in cell text and popover chips |
| **IT-184** | Add keyboard navigation, rich issue options, and compact overflow to dependency columns | `DependencyCellPopover` UX, $O(V + E)$ cycle BFS, `truncate` cell overflow, read-only external rows |

> **Note on `IT-178`:** Fetching `blocks` / `blocked_by` relations in `supabase/functions/share-roadmap/index.ts` for `SharedView` snapshots is tracked separately under the `Shared roadmap parity` milestone (`IT-178`). In `SharedView`, the `Duration`, `Blocked by`, and `Blocks` columns render in read-only mode.

---

## 2. Schedule Columns (`src/utils/scheduleColumns.ts`)

Extend `ColumnKey` and `COLUMN_DEFS` with three optional schedule columns, all hidden by default:

| Key | Header Label | Picker Label | `defaultWidth` | `minWidth` | Placement in `COLUMN_DEFS` |
|---|---|---|---|---|---|
| `'duration'` | `Duration` | `Duration` | `80` | `68` | Immediately after `'due'` |
| `'blockedBy'` | `Blocked by` | `Blocked by` | `140` | `100` | After `'progress'` |
| `'blocks'` | `Blocks` | `Blocks` | `140` | `100` | After `'blockedBy'` |

- **`DEFAULT_VISIBLE_COLUMNS`** remains `['id', 'task', 'assignee', 'status', 'due']`.
- **`NARROW_COLUMNS`** (`< 768px`) remains `['id', 'task']` so mobile layouts keep the pinned pair compact.
- **Multi-year `Start` / `Due` widths (`IT-190`):** `IT-190` widens `defaultWidth` for `'start'` and `'due'` from `86` to `104` (keeping `minWidth: 70`) so multi-year dates like `Apr 30, 2027` fit without truncation, paired with a one-shot migration that bumps stored `86 → 104` only when `gantt_column_widths` already exists in `localStorage`. Note: when both `Start` and `Due` are visible together at a `1280px` viewport, default total width grows from `824px` to `860px`, crossing the `65%` freeze cap (`832px`) so `Due` unpins (`ID` and `Issue` remain pinned; check E2E specs such as `e2e/inline-editing.spec.ts:1042`).
- **`UnscheduledRow`** (rendered in the unscheduled drawer of `src/components/GanttChart.tsx`) remains out of scope for inline duration and dependency cell editing; unscheduled tasks continue to expose quick due-date scheduling there and full dependency editing via `DetailPanel`.

---

## 3. Duration Column & Workday Math (`IT-173`, `IT-177`, `IT-180`)

> **See also (`Linear alignment & initiatives`):** `docs/superpowers/specs/2026-12-06-initiatives-subinitiatives-design.md` extends `Duration` and whole-bar moves to Project and Initiative rows, which use **calendar days** (`"days"` / `addDays(start, n - 1)`) rather than issue workdays or per-assignee Days Off. `IT-187` also adds `Priority` inline editing (`updateIssuePriority`) across Issue, Project, and Initiative rows.

### 3.1 $O(1)$ Weekday Math & Merged Days-Off Intervals (`src/utils/date.ts`)

`countWorkdaysInclusive(start, end, calendar?)` must handle multi-year spans without linear day-by-day iteration or DST drift:

1. **DST-safe weekday count (`countWeekdaysInclusive`):** Compute `totalDays = daysBetween(s, e) + 1` using `Date.UTC(...)` (avoiding local-midnight DST 23h/25h skew). Calculate `Math.floor(totalDays / 7) * 5` plus the remainder `totalDays % 7` starting from `s.getDay()`. Complexity: $O(1)$.
2. **Applicable `NonWorkDayRange` interval merging:** When `calendar?.entries.length` is non-zero:
   - Filter entries matching company-wide (`!entry.assigneeName`) or the task's normalized `calendar.assignee`.
   - Clamp each matching entry to `[startIso, endIso]`, discarding non-overlapping intervals.
   - Sort intervals by `(start, end)` and merge overlapping or adjacent intervals in $O(K \log K)$ time (where $K$ is the number of applicable days-off entries, typically very small).
   - Subtract `countWeekdaysInclusive(parseIsoLocal(iv.start), parseIsoLocal(iv.end))` for each merged interval and clamp at `0`.
   - Note: `next.start <= cur.end` merges overlapping ranges; contiguous ranges do not double-count shared dates because `countWeekdaysInclusive` operates on disjoint `[start, end]` intervals.
3. **Duration upper bound (`MAX_DURATION_WORKDAYS = 3650`):** Caps inline numeric duration edits to `[1, 3650]` workdays (~14 years) so `addWorkdaysInclusive` cannot block the main thread on arbitrarily huge inputs.

### 3.2 Duration Cell Rendering, Editing & Unit Consistency (`src/components/GanttRow.tsx`)

- **Memoization:** Memoize per-row `workdays` in `GanttRow` with `useMemo` on `[task.startDate, task.due, calendar]` (where `calendar = calendarFor(daysOff, task.assignee)`).
- **Unit abbreviation:**
  - `Duration` column renders `Nd` (e.g., `5d`).
  - `GanttRow` bar-move drag preview `barLabel` uses `(${movedPreview.workdays}d)` instead of `wd` (`IT-177`).
  - `DetailPanel` continues to render `"1 workday"` / `"5 workdays"` where full prose has room.
- **Inline numeric editor (`IT-173`):**
  - Clicking the `Nd` button (when editable: `canDragDue && onReschedule && !isExternalReadOnly`) opens `<input data-inline-edit="duration">`.
  - Accepts positive integers or `Nd` strings (e.g., `"5"` or `"5d"`), validated against `1 <= n <= MAX_DURATION_WORKDAYS`.
  - Computes `nextDue = formatIsoDate(addWorkdaysInclusive(new Date(task.startDate + 'T00:00:00'), n, calendar))` without changing `task.startDate`, and calls `onReschedule(task.uuid, nextDue)` (no-op if `nextDue === task.due`).
  - Commits on `Enter` or blur; cancels cleanly on `Escape` and restores focus to the duration trigger.
- **Missing Start date flow (`IT-180`):**
  - Rows without `task.startDate` display `—` in the `Duration` column with `title="No start date — set Start to calculate duration"`.
  - On editable rows (`!hasStartDate && canDragStart && onRescheduleStart`), clicking `—` opens `SingleDatePicker` (`kind="start"`, `maxDate={task.due}`, `cellAttr="duration"`).
  - Adding `cellAttr?: 'due' | 'start' | 'duration'` on `src/components/SingleDatePicker.tsx` ensures the Duration trigger renders `data-duration-cell={task.id}` (with `aria-label="Set start date to calculate duration for <ID>"`) instead of duplicating `data-start-cell`.
  - **Focus handoff (`pendingDurationFocusRef`):** When the user selects a start date from `SingleDatePicker` in the Duration cell, set `pendingDurationFocusRef.current = true` before calling `onRescheduleStart`. When `hasStartDate` flips from `false` to `true` on re-render, a `useEffect` moves focus onto the newly mounted `Nd` button without auto-opening `<input data-inline-edit="duration">`. Dismissing the picker via outside click or `Escape` clears `pendingDurationFocusRef` so focus is never hijacked later.
  - Non-editable in `SharedView` and on locked external rows (`—` renders as plain text).

---

## 4. Bi-Directional Bar Connection Dots & Drag UX (`IT-174`, `IT-176`, `IT-179`)

### 4.1 Left (`Blocked by`) and Right (`Blocks`) Dots (`src/components/GanttRow.tsx`)

- Render two connection handles inside `.group/bar` (which keeps `pointer-events-none` so vertical/horizontal timeline panning works anywhere outside the bar and dots; the bar and both dots set `pointer-events-auto`):
  - **Left dot (`data-connect-dot="blockedBy"`):** Positioned immediately left of the bar (`left: -16px`), starts an incoming blocker connection (`onConnectStart?.(task.id, 'blockedBy', e)`).
    - `title` / `aria-label`: `"Add blocker (drag to another task)"`
  - **Right dot (`data-connect-dot="blocks"`):** Positioned immediately right of the bar (`left: Math.max(displayBarWidth, 20) + 4`).
    - `title` / `aria-label`: `"Add blocked task (drag to another task)"`
- **Z-index layering:** Both dots sit at `z-[4]` — above `DependencyArrows` (`z-[1]`) and `.gantt-bar` (`z-[2]`), and below frozen table columns (`z-[5]` / `z-[6]`) and sticky headers (`z-[9]`).
- **Rest vs. hover visibility:** Dots appear at `opacity-0 group-hover/bar:opacity-100` (and row hover) when that side has no dependencies, and remain subtly visible at `opacity-55` at rest when dependencies already exist (`task.blockedBy.length > 0` for left dot, `task.blocks.length > 0` for right dot). Dots are hidden on completed bars (`isDone`) or when `!canConnect` (`SharedView` or read-only external tasks).

### 4.2 Narrow-Bar Floating Label Offset (`IT-176`)

When `barIsNarrow && !isAnyDrag`, the floating label renders outside the right edge of the bar (`displayBarLeft + Math.max(displayBarWidth, 20)`), which collides with the right connection dot (`+4px`, `12px` wide) when `canConnect && !isDone`.

- When `canConnect && !isDone && task.blocks.length > 0` (right dot is visible at rest): set inline `left` offset to `+20px` instead of `+6px`.
- When `canConnect && !isDone && task.blocks.length === 0` (right dot appears on hover): keep `+6px` at rest and apply `transition-transform duration-150 group-hover:translate-x-[14px]` so the label smoothly clears the dot on hover.
- When `!canConnect || isDone` (e.g., `SharedView` or completed tasks where no dot renders): keep `+6px` with no shift.

### 4.3 Connection Drag, $O(1)$ Highlighting & `Escape` Cancel (`src/components/GanttChart.tsx`)

Update `handleConnectStart(taskId, direction, e)` in `GanttChart.tsx`:

1. **Direction-aware anchor & relation commit:**
   - `direction === 'blocks'`: anchor `connectingSourcePos` at `barRect.right - containerRect.left` (mid-Y). On valid drop onto `targetId`, call `onCreateRelation(taskId, targetId)` (`taskId` blocks `targetId`).
   - `direction === 'blockedBy'`: anchor `connectingSourcePos` at `barRect.left - containerRect.left` (mid-Y). On valid drop onto `targetId`, call `onCreateRelation(targetId, taskId)` (`targetId` blocks `taskId`), and invert the preview path direction (`buildArrowPath({ fromX: mx, fromY: my, toX: src.x, toY: src.y })`) so the preview arrow points into the dragged task's left edge.
2. **Project summary bar exclusion:** Target lookup ignores `[data-project-summary-bar]` elements (`if (targetBar.closest('[data-project-summary-bar]')) ...` or ensure summary bars do not carry `[data-task-bar]` / are explicitly excluded).
3. **$O(1)$ target bar highlight (`lastHighlightedBar`):** Replace `container.querySelectorAll('[data-task-bar]')` inside `onMove` and `onUp` with a `let lastHighlightedBar: HTMLElement | null = null` closure variable. On each `mousemove`, only remove `ring-2 ring-accent` from `lastHighlightedBar` when the hovered bar changes, and add them to the new `targetBar`.
4. **Capture-phase `Escape` cancel (`IT-179`):** Register a capture-phase `keydown` listener (`document.addEventListener('keydown', onKeyDown, true)`) for the duration of the drag:
   - On `e.key === 'Escape'`: call `e.preventDefault()` and `e.stopPropagation()` (preventing `DetailPanel`, `CellMenu`, or search clears from reacting), clear `lastHighlightedBar`, hide `connectionSvgRef`, reset `document.body.style.cursor = ''`, reset `connectingFromRef` / `setIsConnecting(false)`, and remove `mousemove`, `mouseup`, and `keydown` listeners without calling `onCreateRelation`.
   - Also run cleanup on unmount so no dangling listeners remain if the chart unmounts mid-drag.

---

## 5. Editable `Blocked by` & `Blocks` Columns (`IT-174`, `IT-183`, `IT-184`)

### 5.1 Table Cell Display & Read-Only Gating (`src/components/GanttRow.tsx`)

- **Shared $O(1)$ task lookup (`taskByIdMap`):** `GanttChart` builds `taskByIdMap = useMemo(() => new Map(allKnownTasks.map((t) => [t.id, t])), [allKnownTasks])` once and passes it down to `GanttRow` and `DependencyCellPopover`, avoiding repeated linear scans across `allKnownTasks`.
- **Compact overflow & ordering:** Render comma-separated dependency IDs inside a CSS `truncate` container so widening the column reveals more IDs while keeping table rows single-line and exports crisp. Preserve Linear / insertion order from `task.blockedBy` / `task.blocks` (never re-sort existing dependency lists).
- **Tooltip:** Full multi-line `title` listing `<ID> · <Title>` for every linked issue (resolved via `taskByIdMap`).
- **Violation highlighting (`IT-183`):** In the `blockedBy` cell, any blocker ID present in `depViolation` (`depViolationSet.has(id)`) renders in amber (`text-high`) so conflicting blockers stand out immediately alongside the warning triangle in the `Issue` column.
- **Read-only gating:** Dependency cell editing is enabled if and only if:
  ```ts
  Boolean(inlineEdit && onCreateRelationsByIdentifiers && onRemoveRelation) && !isExternalReadOnly && !task.isExternal
  ```
  - **Always read-only in `SharedView`** (no `inlineEdit` / relation handlers).
  - **Always read-only on `isExternal` ghost rows, even when `allowExternalEdits` is unlocked**, because external ghost rows only hold relations pointing to the active project rather than their full home-project dependency graph.

### 5.2 `DependencyCellPopover` (`src/components/DependencyCellPopover.tsx`)

Only mount `DependencyCellPopover` when `menu === 'blockedBy' || menu === 'blocks'`. Built on `AnchoredPopover` with `data-inline-menu` and `role="combobox"` / `role="listbox"` semantics matching `src/components/CellMenu.tsx`:

1. **Current dependencies chip strip:**
   - Displays each linked ID as a removable chip (preserving `task.blockedBy` / `task.blocks` order) with an `×` remove button calling `onRemoveRelation` in the proper direction (`(chipId, task.id)` for `blockedBy`, `(task.id, chipId)` for `blocks`).
   - Violated blocker IDs (`depViolation` in `blockedBy` mode) render with amber `text-high` styling (amber border/tint) matching the table cell (`IT-183`).
2. **$O(V + E)$ Cycle-Forbidden Set (`src/utils/dependencies.ts`):**
   - `computeCycleForbiddenIds(tasks, task.id, direction)` runs a single BFS per popover open / `tasks` change:
     - `direction === 'blockedBy'`: follows `.blocks` edges downstream from `task.id` (`blocksMap`), because adding `X -> task.id` creates a cycle iff `X === task.id` or `task.id` reaches `X`.
     - `direction === 'blocks'`: follows `.blockedBy` edges upstream from `task.id` (`blockedByMap`), because adding `task.id -> X` creates a cycle iff `X === task.id` or `X` reaches `task.id`.
   - Per-keystroke option filtering checks `forbiddenIds.has(candidate.id)` and `alreadyLinkedSet.has(candidate.id)` in $O(1)$.
3. **Informative candidate options (`IT-184`):**
   - Sort eligible loaded candidates with current-project issues before external/unscheduled ones.
   - Each option displays `<StatusIcon>`, issue `id`, `title`, and either the external `projectName` badge or an `(unscheduled)` badge.
4. **Keyboard navigation (`IT-184`):**
   - `ArrowDown` / `ArrowUp` move highlight via `getNextHighlightIndex` from `src/utils/dropdown.ts`; `Home` / `End` jump to first/last option.
   - `Backspace` when the search input is empty removes the last chip in the strip.
   - `Escape` closes the popover and returns focus to the cell trigger button (stopping propagation so row/global shortcuts do not fire).
5. **Single partial token vs. Linear lookup fallback (`IT-181`, `IT-184`):**
   - When the input contains a **single** token (e.g. `ENG-10`) and loaded matches exist (e.g. `ENG-101`, `ENG-102`), keep the top matching loaded option highlighted on `Enter`, and append `"Look up & add ENG-10 from Linear"` as the bottom fallback option whenever no exact loaded ID match exists.
   - When `filtered.length === 0` and the single token looks like a Linear identifier (e.g., `/^[A-Z][A-Z0-9]*-\d+$/i`), auto-highlight the `"Look up & add <ID> from Linear"` option so pressing `Enter` resolves it directly.
   - Empty state when no eligible loaded candidates exist (and input is empty): display `"Type any Linear ID (e.g. ENG-42) to link across projects"`.

---

## 6. Multi-ID Batch Entry, Cross-Project Resolution & Undo (`IT-174`, `IT-181`, `IT-182`)

### 6.1 Token Parsing (`src/utils/dependencies.ts`)

`parseIssueIdTokens(raw, maxTokens = 20)` splits on `/[\s,]+/`, uppercases each token, deduplicates case-insensitively while preserving first-seen order, and caps submissions at `20` tokens (`truncated: true` if exceeded, surfaced as feedback). `isMultiToken` is `true` when `parts.length > 1`.

### 6.2 On-Demand Linear Lookup (`src/api/linear.ts`)

`fetchIssueByIdentifier(apiKey, identifier, currentProjectId)`:

- Executes `ISSUE_BY_IDENTIFIER_QUERY` selecting all `Task` metadata **including `comments(first: 50)`** (so `pickScheduleComment` + `resolveIssueSchedule` accurately resolve `startDate` / `dueDate` on newly linked external issues).
- Throws a friendly `Issue <ID> not found` error when missing or `entity not found`.
- Rejects canceled or duplicate issues via `isIgnoredIssueState(node.state, node.canceledAt)`.
- Routes the returned task cleanly:
  - If `currentProjectId && node.project?.id === currentProjectId`: `isExternal` stays `undefined` (local issue).
  - Otherwise: marks `isExternal: true` (and `isUnscheduledExternal: true` if neither `schedule.dueDate` nor `project.targetDate` exists) and returns `projectSummary` when present.

### 6.3 Batch Relation Creation, Partial Failures & Undo (`src/hooks/useLinearData.ts`)

`createRelationsByIdentifiers(taskId, direction, rawInput)`:

1. **Pre-validation & lookup:**
   - Parse tokens with `parseIssueIdTokens(rawInput, 20)`.
   - Skip `fetchIssueByIdentifier` for any identifier already present in `allKnownTasks` (via `taskByIdMap`).
   - Query only unloaded identifiers concurrently; collect lookup errors per token.
   - Pre-validate self-dependencies, already-linked edges, and cumulative cycles (updating an in-memory graph snapshot as each candidate passes validation so `A -> B` and `B -> A` in the same paste cannot both slip through).
2. **Concurrent mutations & single batched state update:**
   - Apply optimistic relation updates + newly fetched external/local tasks in a **single batched React state update** across `tasks`, `unscheduledTasks`, `externalTasks`, and `externalUnscheduledTasks` (no per-item re-render loop).
   - Run `createIssueRelation` calls concurrently via `Promise.allSettled`.
3. **Partial-failure retention & single batch `UndoCommand` (`IT-181`):**
   - If any mutation fails, immediately revert only the failed optimistic edges (preserving succeeded edges and pruning unlinked fetched externals if none of their links succeeded).
   - Construct **one** batch `UndoCommand` solely for the relations that succeeded; its `revertLocal` calls `pruneUnlinkedExternalTasks` and `rollbackRevert` restores any pruned external tasks.
   - Return failed tokens + error messages to `DependencyCellPopover` so only the failed token(s) remain in the input with a clear inline error message (and succeeded chips are already visible).
4. **Session expiration handling:** Catch `authentication expired` errors identically to `createRelation` by calling `toastError('Linear session expired. Reconnecting...')` and `onAuthErrorRef.current?.()`.
5. **Single `createRelation` cycle & undo hardening (`IT-174`):**
   - Upgrade `createRelation` to check transitive cycles via `wouldCreateDependencyCycle` (replacing the 1-hop `targetTask.blocks.includes(sourceTaskId)` check).
   - Run `pruneUnlinkedExternalTasks` in `createRelation`'s `UndoCommand.revertLocal` (restoring pruned external tasks in `rollbackRevert`).
6. **Stale closure fix in `removeRelation` (`IT-174`):**
   - Read `tasksRef.current` / `unscheduledTasksRef.current` inside `removeRelation` when computing `updatedLocals` for `pruneUnlinkedExternalTasks` so rapid consecutive `Backspace` / chip-click removals do not read stale closure arrays.
7. **Hidden cross-project toast (`IT-182`):**
   - Maintain `showExternalRef` inside `useLinearData.ts`. When `createRelation` or `createRelationsByIdentifiers` links at least one `isExternal` issue while `!showExternalRef.current`, append `(cross-project rows hidden)` to the confirmation toast (e.g., `ENG-1 now blocks CTRL-4 (cross-project rows hidden)`).

---

## 7. Verification & Testing Matrix

### 7.1 Unit & Component Tests (Vitest)

- `src/utils/date.test.ts`: DST transition equivalence tests, overlapping/adjacent `NonWorkDayRange` interval merging, per-assignee PTO filtering, and `MAX_DURATION_WORKDAYS` bounds.
- `src/utils/scheduleColumns.test.ts`: `duration`, `blockedBy`, `blocks` definitions, canonical column order, and unchanged `DEFAULT_VISIBLE_COLUMNS` / `NARROW_COLUMNS`.
- `src/utils/dependencies.test.ts`: `computeCycleForbiddenIds` (both `blockedBy` and `blocks` directions, multi-hop transitive cycles, self-edges), `wouldCreateDependencyCycle`, and `parseIssueIdTokens` (whitespace/comma splitting, uppercasing, deduplication, `20`-token cap).
- `src/api/linear.test.ts`: `fetchIssueByIdentifier` (`comments(first: 50)` schedule resolution, `not found` errors, `isIgnoredIssueState` rejection, local vs. external routing).
- `src/hooks/useLinearData.test.ts`: Transitive cycle rejection in `createRelation`, `pruneUnlinkedExternalTasks` on Undo + restore on `rollbackRevert`, `removeRelation` rapid consecutive removals using refs, `createRelationsByIdentifiers` batch success / partial failure / `authentication expired`, `(cross-project rows hidden)` toast when `!showExternalRef.current` (with `fetchIssueByIdentifier` mocked in `mockLinear`).
- `src/components/GanttRow.test.ts`: SSR assertions for `Duration` (`Nd`, `—`, `data-duration-cell`, `MAX_DURATION_WORKDAYS`), bi-directional `data-connect-dot` handles (`z-[4]`, `opacity-55` rest state, distinct `aria-label`s), narrow-bar floating label offsets (`+20px` / `group-hover:translate-x-[14px]`), `d` bar-move preview labels, `Blocked by` / `Blocks` `truncate` cells, `depViolation` amber `text-high`, and read-only enforcement on `isExternal` rows.
- `src/components/GanttChart.test.ts`: Connection drag direction flipping (`blocks` vs. `blockedBy`), `[data-project-summary-bar]` exclusion, $O(1)$ `lastHighlightedBar` highlight cleanup, and capture-phase `Escape` cancellation.
- `src/components/DependencyCellPopover.test.tsx` (`happy-dom`): `ArrowUp`/`ArrowDown`/`Home`/`End` + `Enter` navigation, `Backspace` chip removal on empty input, `Escape` focus restoration, single partial token vs. Linear lookup fallback, `"Type any Linear ID (e.g. ENG-42) to link across projects"` empty state, `depViolation` chip styling, and batch error retention.

### 7.2 End-to-End Tests (Playwright)

- `e2e/inline-editing.spec.ts`: Inline Duration numeric editing, missing Start date `—` picker flow (`SingleDatePicker` -> `Nd` focus handoff), `Blocked by` / `Blocks` popover single & multi-ID entry, `Backspace` chip removal, and read-only checks.
- `e2e/dependencies-subtasks.spec.ts`: Bi-directional left/right bar connection dot dragging, `Escape` mid-drag cancel, `(cross-project rows hidden)` toast verification, and `d` bar-drag preview unit checks.
