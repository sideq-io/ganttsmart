export interface Task {
  id: string; // display identifier (e.g., "SEED-14")
  uuid: string; // Linear UUID for mutations
  title: string;
  description: string;
  due: string;
  startDate: string | null;
  priorityVal: number;
  priority: string;
  status: string;
  statusType: string;
  assignee: string;
  /** Linear user UUID of the assignee, or null when unassigned */
  assigneeId?: string | null;
  url: string; // direct Linear URL
  teamId: string; // team UUID for workflow states
  blocks: string[];
  blockedBy: string[];
  progress: number;
  totalChildren: number;
  completedChildren: number;
  completedAt?: string;
  /** Display identifier of the parent issue (e.g., "ENG-100") when this is a sub-issue; matches another task's `id` */
  parentId?: string | null;
  /** True when `due` was derived from project.targetDate (issue has no explicit due date) */
  isDueImplicit?: boolean;
  /** Linear project milestone this issue belongs to, if any */
  milestoneId?: string | null;
  /** Linear project UUID when known (populated for cross-project dependency tasks) */
  projectId?: string | null;
  /** Linear project name when task comes from another project */
  projectName?: string | null;
  /** True when rendered as a cross-project dependency ghost row */
  isExternal?: boolean;
  /** True when a local issue has neither an explicit due date nor a project targetDate */
  isUnscheduled?: boolean;
  /** True when an external dependency has no explicit due date or project targetDate */
  isUnscheduledExternal?: boolean;
}

/**
 * A day off: a company closure or one person's time off, as one date or an inclusive range (`YYYY-MM-DD`).
 * Without `assigneeName` it is company-wide; with it, only that person's tasks skip the days.
 */
export interface DayOff {
  id: string;
  label: string;
  startDate: string;
  endDate: string;
  assigneeName: string | null;
}

export type NewDayOff = Omit<DayOff, 'id'>;

export interface Project {
  id: string;
  name: string;
}

export type ScopeKind = 'workspace' | 'none' | 'initiative' | 'project';

export interface ActiveScope {
  kind: ScopeKind;
  /** Initiative UUID or Project UUID; empty string when kind === 'workspace' or kind === 'none' */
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

export interface ProjectStatus {
  id: string;
  name: string;
  type: string; // 'backlog' | 'planned' | 'started' | 'completed' | 'canceled'
  position: number;
  color?: string;
}

export interface ProjectNode {
  id: string;
  slugId?: string | null;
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
  /** Display ID: slug/short ID for initiatives and projects ('INIT'/'PROJ' fallback), 'ENG-123' for issues */
  id: string;
  /** Underlying Linear UUID (for mutations & normalized lookups) */
  uuid: string;
  title: string;
  description: string;
  startDate: string | null;
  due: string;
  isStartImplicit?: boolean;
  isDueImplicit?: boolean;
  /** True when a project/initiative has no targetDate and `due` falls back to `startDate` solely to anchor its bar */
  isDuePlaceholder?: boolean;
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
  /** True when active row filters forced this row open due to matching scheduled descendants */
  isAutoExpanded?: boolean;
  isLoadingChildren?: boolean;
  /** Non-empty on issue rows; empty on initiative/project rows */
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

export type DetailPanelItem =
  | { kind: 'issue'; data: Task }
  | { kind: 'project'; data: ProjectNode }
  | { kind: 'initiative'; data: InitiativeNode };

export interface ProjectSummary {
  id: string;
  name: string;
  startDate: string | null;
  targetDate: string | null;
  milestones: Milestone[];
}

export interface Milestone {
  id: string;
  name: string;
  targetDate: string | null;
  description?: string;
  sortOrder?: number;
  createdAt?: string;
  updatedAt?: string;
  /** True when targetDate is null in Linear and an effective date was derived client-side */
  isTargetImplicit?: boolean;
  /** Resolved target date on the timeline (explicit targetDate, or derived date when implicit) */
  effectiveTargetDate?: string;
  /** Number of active assigned issues (used when target date is derived) */
  derivedIssueCount?: number;
}

export interface WorkflowState {
  id: string;
  name: string;
  type: string; // 'triage' | 'backlog' | 'unstarted' | 'started' | 'completed' | 'canceled' | 'duplicate'
  position: number;
}

/** A Linear user an issue can be assigned to */
export interface AssignableUser {
  id: string;
  name: string;
  displayName: string;
}

/** Handlers that enable editing status, assignee, priority, and title directly from schedule table cells */
export interface InlineEditHandlers {
  loadWorkflowStates: (teamId: string) => Promise<WorkflowState[]>;
  loadAssignableUsers: (teamId: string) => Promise<AssignableUser[]>;
  setStatus: (taskUuid: string, state: WorkflowState) => Promise<void>;
  setAssignee: (taskUuid: string, user: AssignableUser | null) => Promise<void>;
  setPriority?: (taskUuid: string, priorityVal: number) => Promise<void>;
  renameTask: (taskUuid: string, title: string) => Promise<void>;
}

/** Unified inline edit handlers supporting issues, projects, and initiatives. */
export interface RowInlineEditHandlers {
  loadWorkflowStates: (teamId: string) => Promise<WorkflowState[]>;
  loadAssignableUsers: (teamId: string) => Promise<AssignableUser[]>;
  loadProjectStatuses: () => Promise<ProjectStatus[]>;
  setStatus: (row: GanttRowItem, stateOrStatus: WorkflowState | ProjectStatus | InitiativeStatus) => Promise<void>;
  setAssignee: (row: GanttRowItem, user: AssignableUser | null) => Promise<void>;
  setPriority?: (row: GanttRowItem, priorityVal: number) => Promise<void>;
  renameRow: (row: GanttRowItem, title: string) => Promise<void>;
}

export const PRIORITY_MAP: Record<number, string> = {
  0: 'None',
  1: 'Urgent',
  2: 'High',
  3: 'Medium',
  4: 'Low',
};

export type TimeScale = 'day' | 'week' | 'month' | 'quarter';

export interface Filters {
  assignee: string;
  status: string;
  search: string;
  dateFrom: string;
  dateTo: string;
  showCompleted: boolean;
}
