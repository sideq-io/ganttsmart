# GanttSmart

GanttSmart draws a Linear **Workspace** as an interactive Gantt roadmap and writes schedule changes back to Linear. Linear remains the system of record; GanttSmart owns only the **Day Off** calendar and each viewer's display preferences.

## Language

### Workspace structure

**Workspace**:
The Linear workspace a roadmap is drawn from, and the root of the **Workspace Tree**.

**Initiative**:
A Linear initiative. An Initiative may contain other Initiatives and any number of **Projects**.

**Sub-initiative**:
An **Initiative** whose parent is another Initiative.

**Project**:
A Linear project. A Project holds **Issues** and **Milestones**, and belongs to zero or more **Initiatives**.

**Issue**:
A Linear issue. Issues may nest, so an Issue can be the parent of other Issues.
_Avoid_: Task, Item, Story, Ticket. (The code's `Task` type is this concept; the name is a historical mismatch.)

**Milestone**:
A dated checkpoint inside a **Project**, drawn as a diamond rather than a bar.

### The chart

**Row**:
One line in the chart. A Row is an **Initiative**, a **Project**, or an **Issue** — "Row" is the word for all three at once.
_Avoid_: Item, Node, Entry.

**Workspace Tree**:
The ordered, nested set of **Rows** shown for the current **Active Scope**, including which Rows are collapsed.

**Active Scope**:
The slice of the **Workspace** currently charted: the whole Workspace, one **Initiative**, one **Project**, or **None**. The Active Scope decides which Rows exist, which **Issues** count as **External**, and which saved ordering and zoom level apply.
_Avoid_: View, Selection, Context, Filter.

**None**:
The **Active Scope** holding **Projects** that belong to no **Initiative**.
_Avoid_: Orphan, Unassigned, Standalone.

### Scheduling

**Schedule**:
A **Row**'s start date and due date, taken together. Rescheduling always moves a Schedule, never a single date in isolation.

**Due Date**:
The day a **Row** is meant to be finished. Linear calls this a target date on **Projects** and **Initiatives**.
_Avoid_: End date, deadline, target date.

**Implicit Due Date**:
A **Due Date** an **Issue** inherits from its **Project** because it has none of its own.
_Avoid_: Derived date, fallback date.

**Unscheduled**:
A **Row** with no **Due Date** of its own and none to inherit. Unscheduled Rows cannot be placed on the timeline and are listed separately beneath it.

**Ongoing**:
A **Project** or **Initiative** that has started but has no **Due Date**. An Ongoing Row is drawn but is never **Overdue**.

**Schedule State**:
How a **Row** is tracking against its **Schedule**, and the only thing a bar's colour means. Exactly one of: **Done**, **Overdue**, **In Progress**, **Late to Start**, **Not Started**. Earlier states win, so a Row that finished late is Done rather than Overdue, and a Row past its **Due Date** is Overdue whether or not anyone is working on it. A Row without a start date is never Late to Start.
_Avoid_: Status (that is Linear's own workflow state), health, RAG.

**Workday**:
A day that is neither a weekend nor a **Day Off** for the **Row**'s assignee. **Issues** are scheduled in Workdays; **Projects** and **Initiatives** are scheduled in calendar days.
_Avoid_: Business day, working day.

**Day Off**:
A date or inclusive date range on which no work happens: either a company-wide closure or one person's time off. Day Offs are shared by the whole team and are the only domain data GanttSmart stores itself.
_Avoid_: Holiday, non-work day, PTO, blackout.

**Duration**:
How long a **Row** takes: **Workdays** for an **Issue**, calendar days for a **Project** or **Initiative**.

### Dependencies

**Dependency**:
A Linear blocks / blocked-by relation between two **Issues**, drawn as an arrow between their bars.
_Avoid_: Link, relation, edge, predecessor.

**Blocker**:
The **Issue** on the blocking side of a **Dependency**.

**Dependency Violation**:
A **Dependency** whose dates contradict it — the blocked **Issue** is scheduled to start before its **Blocker** is due.
_Avoid_: Conflict, clash, overlap.

**External Issue**:
An **Issue** from a **Project** outside the **Active Scope**, shown only because a **Dependency** reaches it. External Issues are read-only by default and disappear when the last Dependency to them is removed.
_Avoid_: Ghost row, foreign task, cross-project task.
