import { backend } from '@/backend';
import {
  PRIORITY_MAP,
  type AssignableUser,
  type DateResolution,
  type InitiativeHealth,
  type InitiativeNode,
  type InitiativeStatus,
  type Milestone,
  type Project,
  type ProjectNode,
  type ProjectStatus,
  type ProjectSummary,
  type Task,
  type WorkflowState,
} from '@/types';
import { getFeedbackConfig, type FeedbackEnv, type FeedbackType } from '@/utils/feedback';
import { isIgnoredIssueState, type IssueStateLike } from '@/utils/issues';
import { buildEntityDeepLink, buildProjectDeepLink } from '@/utils/projectDeepLink';
import { normalizeInitiativeStatusType, normalizeProjectStatusType } from '@/utils/scheduleState';
import { sortTasks } from '@/utils/tasks';

// ---- Rate limiter: debounce + queue ----
let pendingRequests = 0;
const MAX_CONCURRENT = 4;
const requestQueue: Array<() => void> = [];

function waitForSlot(): Promise<void> {
  if (pendingRequests < MAX_CONCURRENT) {
    pendingRequests++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    requestQueue.push(() => {
      pendingRequests++;
      resolve();
    });
  });
}

function releaseSlot() {
  pendingRequests--;
  const next = requestQueue.shift();
  if (next) next();
}

/**
 * Fetch rejects with a TypeError on network failures (Chrome: "Failed to fetch",
 * Firefox: "NetworkError when attempting to fetch resource.", Safari: "Load failed").
 * AbortError is explicitly excluded so cancelled requests are never retried.
 */
export function isRetryableNetworkError(error: unknown): boolean {
  if (error == null || typeof error !== 'object') return false;
  if ((error as { name?: unknown }).name === 'AbortError') return false;
  return error instanceof TypeError || (error instanceof Error && error.name === 'TypeError');
}

const RETRY_AFTER_MIN_MS = 1_000;
const RETRY_AFTER_MAX_MS = 30_000;
const RETRY_AFTER_DEFAULT_MS = 2_000;

export function parseRetryAfterMs(header: string | null): number {
  let baseMs = RETRY_AFTER_DEFAULT_MS;
  if (header) {
    const trimmed = header.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const secs = parseInt(trimmed, 10);
      if (Number.isFinite(secs)) baseMs = secs * 1000;
    } else {
      const dateMs = Date.parse(trimmed);
      if (!Number.isNaN(dateMs)) {
        baseMs = dateMs - Date.now();
      }
    }
  }
  const clamped = Math.min(RETRY_AFTER_MAX_MS, Math.max(RETRY_AFTER_MIN_MS, baseMs));
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(RETRY_AFTER_MAX_MS, Math.max(RETRY_AFTER_MIN_MS, clamped + jitter));
}

interface GqlOptions {
  retries?: number;
  networkRetries?: number;
  retryable?: boolean;
}

interface GraphQLErrorItem {
  message?: string;
  extensions?: { code?: string };
}

function isRateLimitGraphQLError(errors: GraphQLErrorItem[], firstMsg: string): boolean {
  if (/rate.?limit/i.test(firstMsg)) return true;
  return errors.some((err) => err.extensions?.code?.toUpperCase() === 'RATELIMITED');
}

// ---- Core GraphQL with retry + rate limit awareness ----
async function gql<T = Record<string, unknown>>(
  apiKey: string,
  query: string,
  variables?: Record<string, unknown>,
  options: GqlOptions = {},
): Promise<T> {
  const retryable = options.retryable ?? true;
  const retries = retryable ? (options.retries ?? 2) : 0;
  const networkRetries = retryable ? (options.networkRetries ?? 1) : 0;

  await waitForSlot();
  let slotReleased = false;
  const releaseOnce = () => {
    if (!slotReleased) {
      slotReleased = true;
      releaseSlot();
    }
  };

  let nextRetry: { waitMs: number; options: GqlOptions };

  try {
    const res = await backend.linearRequest(apiKey, variables !== undefined ? { query, variables } : { query });

    // Rate limited — retry after delay
    if (res.status === 429) {
      if (retries > 0) {
        nextRetry = {
          waitMs: parseRetryAfterMs(res.headers.get('retry-after')),
          options: { retries: retries - 1, networkRetries, retryable },
        };
      } else {
        throw new Error('Rate limited by Linear API. Please wait a moment and try again.');
      }
    } else if (!res.ok) {
      const text = await res.text().catch(() => '');
      if (res.status === 401) throw new Error('Linear authentication expired. Please reconnect.');
      if (res.status >= 500 && retries > 0) {
        nextRetry = {
          waitMs: 1000,
          options: { retries: retries - 1, networkRetries, retryable },
        };
      } else {
        throw new Error(`Linear API error (${String(res.status)}): ${text || res.statusText}`);
      }
    } else {
      const data: unknown = await res.json();
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('Invalid GraphQL response');
      }

      const rawErrors = (data as { errors?: unknown }).errors;
      const hasErrors = Array.isArray(rawErrors) ? rawErrors.length > 0 : Boolean(rawErrors);
      if (hasErrors) {
        const errorList: GraphQLErrorItem[] = Array.isArray(rawErrors)
          ? (rawErrors as GraphQLErrorItem[])
          : [rawErrors as GraphQLErrorItem];
        const msg = errorList[0]?.message || 'Unknown GraphQL error';
        if (retries > 0 && isRateLimitGraphQLError(errorList, msg)) {
          nextRetry = {
            waitMs: parseRetryAfterMs(res.headers.get('retry-after')),
            options: { retries: retries - 1, networkRetries, retryable },
          };
        } else if (retries > 0 && (msg.includes('timeout') || msg.includes('unavailable'))) {
          // Retry on transient errors
          nextRetry = {
            waitMs: 1000,
            options: { retries: retries - 1, networkRetries, retryable },
          };
        } else {
          throw new Error(msg);
        }
      } else {
        const payload = (data as { data?: unknown }).data;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new Error('Invalid GraphQL response');
        }
        return payload as T;
      }
    }
  } catch (e) {
    // Network errors — retry once (for retryable calls)
    if (networkRetries > 0 && isRetryableNetworkError(e)) {
      nextRetry = {
        waitMs: 1000,
        options: { retries, networkRetries: networkRetries - 1, retryable },
      };
    } else {
      throw e;
    }
  } finally {
    releaseOnce();
  }

  // Run the recursive retry outside try/catch so errors from the retry aren't re-caught here.
  await delay(nextRetry.waitMs);
  return gql<T>(apiKey, query, variables, nextRetry.options);
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---- Debounce helper for drag operations ----
const debounceTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; reject: (reason: unknown) => void }>();

class DebounceCancelled extends Error {
  constructor() {
    super('Debounced call was superseded');
    this.name = 'DebounceCancelled';
  }
}

export { DebounceCancelled };

export function debouncedApiCall<T>(key: string, fn: () => Promise<T>, delayMs = 300): Promise<T> {
  return new Promise((resolve, reject) => {
    const existing = debounceTimers.get(key);
    if (existing) {
      clearTimeout(existing.timer);
      existing.reject(new DebounceCancelled()); // resolve the orphaned promise
    }

    debounceTimers.set(key, {
      timer: setTimeout(() => {
        debounceTimers.delete(key);
        fn().then(resolve, (e: unknown) => {
          reject(e instanceof Error ? e : new Error(String(e)));
        });
      }, delayMs),
      reject,
    });
  });
}

// ---- API functions ----

export async function testAuth(apiKey: string): Promise<{ id: string; name: string }> {
  const data = await gql<{ viewer?: { id: string; name: string } | null }>(apiKey, '{ viewer { id name } }');
  const viewer = data.viewer;
  if (!viewer) throw new Error('Invalid API key');
  return viewer;
}

export const fetchViewer = testAuth;

const PROJECTS_PAGE_SIZE = 250;
const PROJECTS_MAX_PAGES = 20;

export async function fetchProjects(apiKey: string): Promise<Project[]> {
  const byId = new Map<string, Project>();
  let after: string | null = null;
  for (let page = 0; page < PROJECTS_MAX_PAGES; page++) {
    const data: {
      projects?: {
        nodes?: Array<Project | null>;
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      };
    } = await gql(
      apiKey,
      `query Projects($after: String) {
        projects(first: ${String(PROJECTS_PAGE_SIZE)}, after: $after) {
          nodes { id name }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { after },
    );
    const connection = data.projects;
    for (const project of connection?.nodes ?? []) {
      if (project?.id && !byId.has(project.id)) byId.set(project.id, project);
    }
    const next = connection?.pageInfo?.endCursor;
    if (!connection?.pageInfo?.hasNextPage || !next) break;
    after = next;
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const DIRECTORY_PAGE_SIZE = 100;
const DIRECTORY_MAX_PAGES = 20;

const INITIATIVE_CONTENT_HEADING_RE =
  /^[ \t]*(?:\*\*[ \t]*GanttSmart schedule[ \t]*:?[ \t]*\*\*|GanttSmart schedule[ \t]*:)[ \t]*$/im;

interface FenceState {
  char: '`' | '~';
  length: number;
}

function updateFenceState(line: string, current: FenceState | null): { next: FenceState | null; isFenceLine: boolean } {
  const trimmed = line.replace(/^[ \t]+/, '');
  if (!current) {
    const match = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    const fenceRun = match?.[1];
    const rest = match?.[2] ?? '';
    if (!fenceRun) return { next: null, isFenceLine: false };
    const char = fenceRun[0] as '`' | '~';
    if (char === '`' && rest.includes('`')) return { next: null, isFenceLine: false };
    return { next: { char, length: fenceRun.length }, isFenceLine: true };
  }
  const closeMatch = new RegExp(`^${current.char}{${String(current.length)},}[ \\t]*$`).exec(trimmed);
  if (closeMatch) {
    return { next: null, isFenceLine: true };
  }
  return { next: current, isFenceLine: false };
}

function findScheduleBlockBounds(lines: string[]): { startIdx: number; endIdx: number } | null {
  let fence: FenceState | null = null;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (rawLine === undefined) continue;
    const state = updateFenceState(rawLine, fence);
    const insideFence = Boolean(fence) || state.isFenceLine;
    fence = state.next;
    if (insideFence) continue;

    const normalizedHeading = rawLine.replace(/\\(?=[-_*])/g, '');
    if (
      !/^[ \t]*(?:\*\*[ \t]*GanttSmart schedule[ \t]*:?[ \t]*\*\*|GanttSmart schedule[ \t]*:)[ \t]*$/i.test(
        normalizedHeading,
      )
    ) {
      continue;
    }
    let scanIdx = i + 1;
    let endIdx = i + 1;
    let blockFence: FenceState | null = null;
    while (scanIdx < lines.length) {
      const scanLine = lines[scanIdx];
      if (scanLine === undefined) break;
      const fState = updateFenceState(scanLine, blockFence);
      if (fState.isFenceLine || blockFence) {
        break;
      }
      blockFence = fState.next;
      const line = scanLine.replace(/\\(?=[-_*])/g, '');
      if (line.trim() === '') {
        scanIdx++;
        continue;
      }
      if (/^[ \t>*-]*(?:start|end|due)[ \t]*:[ \t]*(?:\d{4}-\d{2}-\d{2}|\d{2}-\d{2}-\d{2})(?!\d)[ \t*]*$/i.test(line)) {
        scanIdx++;
        endIdx = scanIdx;
      } else {
        break;
      }
    }
    return { startIdx: i, endIdx };
  }
  return null;
}

/** Extract `start: YYYY-MM-DD` from an Initiative's `content` (GanttSmart Schedule block or inline) or `description`. */
export function parseInitiativeStartDate(content?: string | null, description?: string | null): string | null {
  const src = (content || '').replace(/\\(?=[-_*])/g, '');
  if (src) {
    const lines = src.split(/\r?\n/);
    const bounds = findScheduleBlockBounds(lines);
    if (bounds) {
      const blockText = lines.slice(bounds.startIdx, bounds.endIdx).join('\n');
      const parsed = parseScheduleComment(blockText);
      if (parsed?.startDate) return parsed.startDate;
    }
    const fromContent = parseStartDate(src);
    if (fromContent) return fromContent;
  }
  if (description) {
    return parseStartDate(description);
  }
  return null;
}

/** Remove any GanttSmart Schedule block and `start:` lines from Markdown overview text for clean display. */
export function stripScheduleBlockFromMarkdown(content: string): string {
  if (!content) return '';
  const lines = content.split(/\r?\n/);
  const bounds = findScheduleBlockBounds(lines);
  const withoutBlock = bounds ? [...lines.slice(0, bounds.startIdx), ...lines.slice(bounds.endIdx)] : lines;
  let fence: FenceState | null = null;
  const normalized = withoutBlock.map((line) => {
    const state = updateFenceState(line, fence);
    const insideFence = Boolean(fence) || state.isFenceLine;
    fence = state.next;
    if (insideFence) return line;
    const unescaped = line.replace(/\\(?=[-_*])/g, '');
    return parseStartDate(unescaped) ? unescaped : line;
  });
  return stripStartDateFromDescription(normalized.join('\n'));
}

/**
 * Upsert or clear the `**GanttSmart Schedule**` start-date block inside an Initiative's `content`.
 * When `startDate` is null and no other text remains, returns `' '` when original content was non-empty
 * because Linear's `initiativeUpdate` ignores empty string `""`.
 */
export function upsertScheduleBlockInMarkdown(
  content: string | null | undefined,
  startDate: string | null,
): string | null {
  const original = content ?? '';
  const stripped = stripScheduleBlockFromMarkdown(original);
  if (startDate) {
    const block = `**GanttSmart Schedule**\nstart: ${startDate}`;
    return stripped ? `${stripped}\n\n${block}` : block;
  }
  if (stripped) return stripped;
  return original.trim() ? ' ' : null;
}

function normalizeDateResolution(raw: unknown): DateResolution | null {
  if (raw === 'month' || raw === 'quarter' || raw === 'halfYear' || raw === 'year') return raw;
  return null;
}

function normalizeInitiativeHealth(raw: unknown): InitiativeHealth | null {
  if (raw === 'onTrack' || raw === 'atRisk' || raw === 'offTrack') return raw;
  return null;
}

function normalizeInitiativeStatus(raw: unknown): InitiativeStatus {
  if (raw === 'Proposed' || raw === 'Planned' || raw === 'Active' || raw === 'Completed' || raw === 'Canceled') {
    return raw;
  }
  return 'Planned';
}

interface RawInitiativeNode {
  id: string;
  slugId?: string | null;
  name: string;
  description?: string | null;
  content?: string | null;
  url?: string | null;
  status?: string | null;
  health?: string | null;
  priority?: number | null;
  targetDate?: string | null;
  targetDateResolution?: string | null;
  completedAt?: string | null;
  archivedAt?: string | null;
  parentInitiative?: { id?: string | null } | null;
  owner?: { id?: string | null; name?: string | null } | null;
}

/**
 * Fetch workspace Initiatives using flat scalar pagination (no nested projects/subInitiatives)
 * so queries stay far below Linear's 10,000 complexity limit.
 */
export async function fetchInitiatives(apiKey: string): Promise<InitiativeNode[]> {
  const byId = new Map<string, InitiativeNode>();
  let after: string | null = null;
  for (let page = 0; page < DIRECTORY_MAX_PAGES; page++) {
    const data: {
      initiatives?: {
        nodes?: Array<RawInitiativeNode | null>;
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      };
    } = await gql(
      apiKey,
      `query InitiativesDirectory($after: String) {
        initiatives(first: ${String(DIRECTORY_PAGE_SIZE)}, after: $after) {
          nodes {
            id
            slugId
            name
            description
            content
            url
            status
            health
            priority
            targetDate
            targetDateResolution
            completedAt
            archivedAt
            parentInitiative { id }
            owner { id name }
          }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { after },
    );
    const conn = data.initiatives;
    for (const node of conn?.nodes ?? []) {
      if (!node?.id || node.archivedAt) continue;
      const status = normalizeInitiativeStatus(node.status);
      if (status === 'Canceled') continue;
      if (byId.has(node.id)) continue;
      const priorityVal = typeof node.priority === 'number' ? node.priority : 0;
      const content = node.content || '';
      const description = node.description || '';
      byId.set(node.id, {
        id: node.id,
        slugId: node.slugId ?? null,
        name: node.name,
        description,
        content,
        url: node.url || '',
        status,
        statusType: normalizeInitiativeStatusType(status),
        health: normalizeInitiativeHealth(node.health),
        priorityVal,
        priority: PRIORITY_MAP[priorityVal] || 'None',
        ownerName: node.owner?.name || 'Unassigned',
        ownerId: node.owner?.id ?? null,
        startDate: parseInitiativeStartDate(content, description),
        targetDate: node.targetDate ?? null,
        targetDateResolution: normalizeDateResolution(node.targetDateResolution),
        parentInitiativeId: node.parentInitiative?.id ?? null,
        ...(node.completedAt ? { completedAt: node.completedAt } : {}),
      });
    }
    const next = conn?.pageInfo?.endCursor;
    if (!conn?.pageInfo?.hasNextPage || !next) break;
    after = next;
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

interface RawProjectDirectoryNode {
  id: string;
  slugId?: string | null;
  name: string;
  description?: string | null;
  url?: string | null;
  startDate?: string | null;
  startDateResolution?: string | null;
  targetDate?: string | null;
  targetDateResolution?: string | null;
  priority?: number | null;
  completedAt?: string | null;
  canceledAt?: string | null;
  archivedAt?: string | null;
  status?: { id?: string | null; name?: string | null; type?: string | null } | null;
  lead?: { id?: string | null; name?: string | null } | null;
  initiatives?: { nodes?: Array<{ id?: string | null }> } | null;
}

/**
 * Fetch workspace Projects with dates, status, lead, and linked initiative IDs using flat pagination
 * (milestones are loaded separately in 25-project batches via `fetchProjectMilestonesBatch`).
 */
export async function fetchProjectDirectory(apiKey: string): Promise<ProjectNode[]> {
  const byId = new Map<string, ProjectNode>();
  let after: string | null = null;
  for (let page = 0; page < DIRECTORY_MAX_PAGES; page++) {
    const data: {
      projects?: {
        nodes?: Array<RawProjectDirectoryNode | null>;
        pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
      };
    } = await gql(
      apiKey,
      `query ProjectDirectory($after: String) {
        projects(first: ${String(DIRECTORY_PAGE_SIZE)}, after: $after) {
          nodes {
            id
            slugId
            name
            description
            url
            startDate
            startDateResolution
            targetDate
            targetDateResolution
            priority
            completedAt
            canceledAt
            archivedAt
            status { id name type }
            lead { id name }
            initiatives(first: 20) { nodes { id } }
          }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { after },
    );
    const conn = data.projects;
    for (const node of conn?.nodes ?? []) {
      if (!node?.id || node.archivedAt) continue;
      if (isIgnoredIssueState(node.status, node.canceledAt)) continue;
      if (byId.has(node.id)) continue;
      const priorityVal = typeof node.priority === 'number' ? node.priority : 0;
      const initiativeIds = (node.initiatives?.nodes ?? [])
        .map((i) => i.id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);
      byId.set(node.id, {
        id: node.id,
        slugId: node.slugId ?? null,
        name: node.name,
        description: node.description || '',
        url: node.url || '',
        startDate: node.startDate ?? null,
        startDateResolution: normalizeDateResolution(node.startDateResolution),
        targetDate: node.targetDate ?? null,
        targetDateResolution: normalizeDateResolution(node.targetDateResolution),
        status: node.status?.name || 'Planned',
        statusId: node.status?.id || '',
        statusType: normalizeProjectStatusType(node.status?.type),
        priorityVal,
        priority: PRIORITY_MAP[priorityVal] || 'None',
        leadName: node.lead?.name || 'Unassigned',
        leadId: node.lead?.id ?? null,
        initiativeIds,
        milestones: [],
        ...(node.completedAt ? { completedAt: node.completedAt } : {}),
      });
    }
    const next = conn?.pageInfo?.endCursor;
    if (!conn?.pageInfo?.hasNextPage || !next) break;
    after = next;
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchProjectStatuses(apiKey: string): Promise<ProjectStatus[]> {
  const data = await gql<{ projectStatuses?: { nodes?: ProjectStatus[] } }>(
    apiKey,
    `query ProjectStatuses {
      projectStatuses(first: 100) {
        nodes {
          id
          name
          type
          position
          color
        }
      }
    }`,
  );
  const nodes = data.projectStatuses?.nodes ?? [];
  return [...nodes].sort((a, b) => a.position - b.position);
}

export { INITIATIVE_CONTENT_HEADING_RE };

// ---- Schedule dates ----
//
// Linear issues have a native `dueDate` but no native start date and no custom fields, so GanttSmart
// stores schedule dates in a dedicated comment on the issue:
//
//   **GanttSmart Schedule**
//   start: YYYY-MM-DD
//   end: YYYY-MM-DD
//
// Precedence when reading:
//   start: schedule comment `start:` -> legacy `start: DD-MM-YY` / `start: YYYY-MM-DD` in the description.
//   end:   schedule comment `end:` (or `due:`) -> issue.dueDate -> project.targetDate (implicit, caller-side).
//          GanttSmart always writes the comment `end:` and the native `dueDate` together so they normally match.
//          If they differ, someone changed one of them outside GanttSmart; the most recently updated of the
//          schedule comment (`comment.updatedAt`) and the issue (`issue.updatedAt`) wins. This keeps edits made
//          to the due date in Linear's own UI visible without ignoring a deliberately edited schedule comment.
//          This includes clearing the due date in Linear: a null `issue.dueDate` on an issue updated after the comment
//          means the date was removed, so the stale comment `end:` is ignored (the task becomes unscheduled/implicit).
//          Writes update the issue first and the comment second so `comment.updatedAt >= issue.updatedAt` afterwards.
// The legacy description tag is never rewritten; the schedule comment simply takes precedence over it.

/** Max issues per comments query. Keep batch * SCHEDULE_COMMENTS_PER_ISSUE far below Linear's 10,000 limit. */
export const SCHEDULE_COMMENT_BATCH_SIZE = 25;
export const SCHEDULE_COMMENTS_PER_ISSUE = 20;

const SCHEDULE_COMMENT_FILTER = 'GanttSmart schedule';
const SCHEDULE_HEADING_RE = /^\s*(?:\*\*\s*GanttSmart schedule\s*:?\s*\*\*|GanttSmart schedule\s*:)/i;
const DATE_TOKEN = '(?:\\d{4}-\\d{2}-\\d{2}|\\d{2}-\\d{2}-\\d{2})(?!\\d)';

export interface ScheduleCommentNode {
  id: string;
  body: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ParsedScheduleComment {
  id: string;
  startDate: string | null;
  endDate: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ResolvedSchedule {
  startDate: string | null;
  dueDate: string | null;
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCFullYear(year);
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parse `YYYY-MM-DD` or legacy `DD-MM-YY` into `YYYY-MM-DD`. */
function parseDateToken(raw: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (iso?.[1] && iso[2] && iso[3]) {
    return toIsoDate(parseInt(iso[1], 10), parseInt(iso[2], 10), parseInt(iso[3], 10));
  }
  const legacy = /^(\d{2})-(\d{2})-(\d{2})$/.exec(raw);
  if (legacy?.[1] && legacy[2] && legacy[3]) {
    return toIsoDate(2000 + parseInt(legacy[3], 10), parseInt(legacy[2], 10), parseInt(legacy[1], 10));
  }
  return null;
}

/** Parse `start: YYYY-MM-DD` or legacy `start: DD-MM-YY` from an issue description (ignoring fenced code blocks). */
export function parseStartDate(description: string): string | null {
  if (!description) return null;
  const startRe = new RegExp(`start:\\s*(${DATE_TOKEN})`, 'i');
  let fence: FenceState | null = null;
  for (const line of description.split(/\r?\n/)) {
    const state = updateFenceState(line, fence);
    const insideFence = Boolean(fence) || state.isFenceLine;
    fence = state.next;
    if (insideFence) continue;
    const match = startRe.exec(line);
    if (match?.[1]) {
      const parsed = parseDateToken(match[1]);
      if (parsed) return parsed;
    }
  }
  return null;
}

/** Strip any `start: ...` tag line (or inline token) from an issue description (ignoring fenced code blocks). */
export function stripStartDateFromDescription(description: string): string {
  if (!description) return '';
  const lines = description.split(/\r?\n/);
  const startLineRe = new RegExp(`^[ \\t>*_~\`-]*start:\\s*${DATE_TOKEN}[ \\t*_\`~-]*$`, 'i');
  const inlineRe = new RegExp(`[ \\t]*[\`*_~]*start:\\s*${DATE_TOKEN}[\`*_~]*[ \\t]*`, 'gi');

  let fence: FenceState | null = null;
  const processed: string[] = [];
  for (const line of lines) {
    const state = updateFenceState(line, fence);
    const insideFence = Boolean(fence) || state.isFenceLine;
    fence = state.next;
    if (insideFence) {
      processed.push(line);
      continue;
    }
    if (startLineRe.test(line)) continue;
    if (!parseStartDate(line)) {
      processed.push(line);
      continue;
    }
    processed.push(
      line
        .replace(inlineRe, ' ')
        .replace(/^[ \t]+/, '')
        .replace(/[ \t]+$/, '')
        .replace(/[ \t]{2,}/g, ' '),
    );
  }

  return processed
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Parse a GanttSmart schedule comment body. Returns null if it is not a schedule comment or has no valid date. */
export function parseScheduleComment(body: string): { startDate: string | null; endDate: string | null } | null {
  const text = body.replace(/\\(?=[-_*])/g, '');
  if (!SCHEDULE_HEADING_RE.test(text)) return null;
  const read = (key: string): string | null => {
    const match = new RegExp(`^[ \\t>*-]*${key}[ \\t]*:[ \\t]*(${DATE_TOKEN})[ \\t*]*$`, 'im').exec(text);
    return match?.[1] ? parseDateToken(match[1]) : null;
  };
  const startDate = read('start');
  const endDate = read('end') ?? read('due');
  if (!startDate && !endDate) return null;
  return { startDate, endDate };
}

export function formatScheduleComment(schedule: { startDate?: string | null; dueDate?: string | null }): string {
  const lines = ['**GanttSmart Schedule**'];
  if (schedule.startDate) lines.push(`start: ${schedule.startDate}`);
  if (schedule.dueDate) lines.push(`end: ${schedule.dueDate}`);
  return lines.join('\n');
}

function timeOf(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
}

/** Latest valid schedule comment (by updatedAt, then createdAt, then position) among an issue's comments. */
export function pickScheduleComment(comments: ScheduleCommentNode[]): ParsedScheduleComment | null {
  let best: ParsedScheduleComment | null = null;
  for (const c of comments) {
    if (typeof c.body !== 'string') continue;
    const parsed = parseScheduleComment(c.body);
    if (!parsed) continue;
    const candidate: ParsedScheduleComment = {
      id: c.id,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      createdAt: c.createdAt ?? null,
      updatedAt: c.updatedAt ?? null,
    };
    if (!best) {
      best = candidate;
      continue;
    }
    const bestTime = timeOf(best.updatedAt || best.createdAt);
    const bestCreated = timeOf(best.createdAt);
    const candTime = timeOf(candidate.updatedAt || candidate.createdAt);
    const candCreated = timeOf(candidate.createdAt);
    if (candTime > bestTime || (candTime === bestTime && candCreated >= bestCreated)) best = candidate;
  }
  return best;
}

/** Combine the schedule comment, native dueDate and legacy description tag into one schedule (see precedence above). */
export function resolveIssueSchedule(input: {
  description?: string | null;
  dueDate?: string | null;
  issueUpdatedAt?: string | null;
  comment?: ParsedScheduleComment | null;
}): ResolvedSchedule {
  const { comment } = input;
  const nativeDue = input.dueDate || null;
  const startDate = comment?.startDate ?? parseStartDate(input.description || '');

  let dueDate = nativeDue;
  if (comment?.endDate) {
    const commentStamp = comment.updatedAt || comment.createdAt;
    const issueIsNewer =
      Boolean(commentStamp) && Boolean(input.issueUpdatedAt) && timeOf(input.issueUpdatedAt) > timeOf(commentStamp);
    if (issueIsNewer && nativeDue === null) {
      // dueDate was cleared in Linear after the schedule comment was written
      dueDate = null;
    } else if (issueIsNewer && nativeDue !== comment.endDate) {
      dueDate = nativeDue;
    } else {
      dueDate = comment.endDate;
    }
  }
  return { startDate, dueDate };
}

const SCHEDULE_COMMENTS_FIELDS = `comments(first: ${String(SCHEDULE_COMMENTS_PER_ISSUE)}, orderBy: updatedAt, filter: { body: { containsIgnoreCase: "${SCHEDULE_COMMENT_FILTER}" } }) {
        nodes { id body createdAt updatedAt }
      }`;

export const SCHEDULE_COMMENTS_QUERY = `query ScheduleComments($ids: [ID!]!) {
  issues(first: ${String(SCHEDULE_COMMENT_BATCH_SIZE)}, filter: { id: { in: $ids } }) {
    nodes {
      id
      updatedAt
      ${SCHEDULE_COMMENTS_FIELDS}
    }
  }
}`;

export const ISSUE_SCHEDULE_QUERY = `query IssueSchedule($id: String!) {
  issue(id: $id) {
    description
    dueDate
    updatedAt
    ${SCHEDULE_COMMENTS_FIELDS}
  }
}`;

interface IssueScheduleSource {
  comment: ParsedScheduleComment | null;
  issueUpdatedAt: string | null;
}

/** Fetch schedule comments in small batches so each request stays far below Linear's 10,000 complexity limit. */
async function fetchScheduleSources(
  apiKey: string,
  issueIds: string[],
  onFailure?: () => void,
): Promise<Map<string, IssueScheduleSource>> {
  const sources = new Map<string, IssueScheduleSource>();
  const batches: string[][] = [];
  for (let i = 0; i < issueIds.length; i += SCHEDULE_COMMENT_BATCH_SIZE) {
    batches.push(issueIds.slice(i, i + SCHEDULE_COMMENT_BATCH_SIZE));
  }
  let failed = false;
  await Promise.all(
    batches.map(async (ids) => {
      try {
        const data = await gql<{
          issues?: {
            nodes?: Array<{
              id: string;
              updatedAt?: string | null;
              comments?: { nodes?: ScheduleCommentNode[] } | null;
            }>;
          };
        }>(apiKey, SCHEDULE_COMMENTS_QUERY, { ids });
        const nodes = data.issues?.nodes ?? [];
        for (const node of nodes) {
          sources.set(node.id, {
            comment: pickScheduleComment(node.comments?.nodes ?? []),
            issueUpdatedAt: node.updatedAt ?? null,
          });
        }
      } catch {
        failed = true;
        console.warn('Failed to fetch schedule comments — falling back to descriptions and due dates');
      }
    }),
  );
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (failed) onFailure?.();
  return sources;
}

const EXTERNAL_PROJECT_BATCH_SIZE = 25;

export const EXTERNAL_PROJECT_MILESTONES_QUERY = `query ExternalProjectMilestones($ids: [ID!]!) {
  projects(first: ${String(EXTERNAL_PROJECT_BATCH_SIZE)}, filter: { id: { in: $ids } }) {
    nodes {
      id
      startDate
      targetDate
      projectMilestones(first: 100) {
        nodes {
          id
          name
          description
          targetDate
          sortOrder
          createdAt
          updatedAt
        }
      }
    }
  }
}`;

interface MilestoneNode {
  id: string;
  name: string;
  description?: string | null;
  targetDate: string | null;
  sortOrder?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

function mapMilestones(nodes: MilestoneNode[] | null | undefined): Milestone[] {
  return (nodes || [])
    .map(
      (m): Milestone => ({
        id: m.id,
        name: m.name,
        targetDate: m.targetDate,
        ...(m.description ? { description: m.description } : {}),
        ...(m.sortOrder !== undefined && m.sortOrder !== null ? { sortOrder: m.sortOrder } : {}),
        ...(m.createdAt ? { createdAt: m.createdAt } : {}),
        ...(m.updatedAt ? { updatedAt: m.updatedAt } : {}),
      }),
    )
    .sort((a, b) => {
      // Chronological where possible; undated milestones last, then by sortOrder
      if (a.targetDate && b.targetDate) return a.targetDate.localeCompare(b.targetDate);
      if (a.targetDate) return -1;
      if (b.targetDate) return 1;
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    });
}

async function fetchExternalProjectMilestones(
  apiKey: string,
  projectIds: string[],
  options: { throwOnError?: boolean; onFailure?: () => void } = {},
): Promise<Map<string, { startDate: string | null; targetDate: string | null; milestones: Milestone[] }>> {
  const result = new Map<string, { startDate: string | null; targetDate: string | null; milestones: Milestone[] }>();
  if (projectIds.length === 0) return result;

  const batches: string[][] = [];
  for (let i = 0; i < projectIds.length; i += EXTERNAL_PROJECT_BATCH_SIZE) {
    batches.push(projectIds.slice(i, i + EXTERNAL_PROJECT_BATCH_SIZE));
  }

  let failed = false;
  await Promise.all(
    batches.map(async (ids) => {
      try {
        const data = await gql<{
          projects?: {
            nodes?: Array<{
              id: string;
              startDate?: string | null;
              targetDate?: string | null;
              projectMilestones?: { nodes?: MilestoneNode[] } | null;
            } | null>;
          };
        }>(apiKey, EXTERNAL_PROJECT_MILESTONES_QUERY, { ids });
        const nodes = data.projects?.nodes ?? [];
        for (const node of nodes) {
          if (!node?.id) continue;
          result.set(node.id, {
            startDate: node.startDate ?? null,
            targetDate: node.targetDate ?? null,
            milestones: mapMilestones(node.projectMilestones?.nodes),
          });
        }
      } catch (e) {
        if (options.throwOnError) throw e;
        failed = true;
        console.warn('Failed to fetch external project milestones — continuing without them');
      }
    }),
  );

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (failed) options.onFailure?.();
  return result;
}

/** Batch-fetch milestones for any list of project IDs (25 projects per request). */
export function fetchProjectMilestonesBatch(
  apiKey: string,
  projectIds: string[],
): Promise<Map<string, { startDate: string | null; targetDate: string | null; milestones: Milestone[] }>> {
  return fetchExternalProjectMilestones(apiKey, projectIds, { throwOnError: true });
}

const PROJECT_ISSUE_FIELDS = `
  id
  identifier
  title
  description
  dueDate
  url
  priority
  state { name type }
  createdAt
  completedAt
  canceledAt
  assignee { id name }
  team { id }
  projectMilestone { id }
  parent { identifier }
`;

const PROJECT_ISSUES_MAX_PAGES = 20;
export const ISSUE_DETAILS_BATCH_SIZE = 25;
export const ISSUE_DETAILS_CHILD_PAGE_SIZE = 50;
const ISSUE_DETAILS_MAX_PAGES = 20;

const RELATED_ISSUE_FIELDS = `
  id
  identifier
  title
  description
  dueDate
  url
  priority
  completedAt
  canceledAt
  state { name type }
  assignee { id name }
  team { id }
  projectMilestone { id }
  project {
    id
    name
    startDate
    targetDate
  }
`;

const ISSUE_CHILD_FIELDS = `
  id
  completedAt
  canceledAt
  state { name type }
`;

export async function fetchIssues(
  apiKey: string,
  projectId: string,
  options?: { onWarning?: (message: string) => void },
): Promise<{
  projectName: string;
  projectStartDate?: string | null;
  projectTargetDate?: string | null;
  tasks: Task[];
  unscheduledTasks: Task[];
  externalTasks: Task[];
  externalUnscheduledTasks: Task[];
  milestones: Milestone[];
  externalProjects: ProjectSummary[];
  warnings: string[];
}> {
  const data = await gql(
    apiKey,
    `query($id: String!) {
      project(id: $id) {
        name
        startDate
        targetDate
        projectMilestones(first: 100) {
          nodes {
            id
            name
            description
            targetDate
            sortOrder
            createdAt
            updatedAt
          }
        }
        issues(first: 250, filter: { completedAt: { null: true }, canceledAt: { null: true } }) {
          nodes {${PROJECT_ISSUE_FIELDS}}
          pageInfo { hasNextPage endCursor }
        }
        doneIssues: issues(first: 100, filter: { completedAt: { null: false }, canceledAt: { null: true } }) {
          nodes {${PROJECT_ISSUE_FIELDS}}
          pageInfo { hasNextPage endCursor }
        }
      }
    }`,
    { id: projectId },
  );

  interface IssueNode {
    id: string;
    identifier: string;
    title: string;
    description: string | null;
    dueDate: string | null;
    url: string;
    priority: number;
    state: { name: string; type: string } | null;
    createdAt: string;
    completedAt: string | null;
    canceledAt?: string | null;
    assignee: { id?: string; name: string } | null;
    team: { id: string } | null;
    projectMilestone: { id: string } | null;
    parent?: { identifier: string } | null;
  }

  interface IssuePageConnection {
    nodes: Array<IssueNode | null>;
    pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  }

  interface ProjectFetchPayload {
    name: string;
    startDate: string | null;
    targetDate: string | null;
    projectMilestones?: { nodes: MilestoneNode[] } | null;
    issues: IssuePageConnection;
    doneIssues: IssuePageConnection;
  }

  const typedData = data as { project?: ProjectFetchPayload | null };
  const project = typedData.project;
  if (!project) throw new Error('Project not found');

  async function collectAllIssuePages(
    initial: IssuePageConnection | undefined,
    completedNull: boolean,
  ): Promise<IssueNode[]> {
    const collected = new Map<string, IssueNode>();
    for (const node of initial?.nodes ?? []) {
      if (node?.id && !collected.has(node.id)) collected.set(node.id, node);
    }
    let hasNext = Boolean(initial?.pageInfo?.hasNextPage);
    let after = initial?.pageInfo?.endCursor ?? null;
    for (let page = 1; hasNext && after && page < PROJECT_ISSUES_MAX_PAGES; page++) {
      const pageData = await gql<{ project?: { issues?: IssuePageConnection } | null }>(
        apiKey,
        `query($id: String!, $after: String!) {
          project(id: $id) {
            issues(first: 250, after: $after, filter: { completedAt: { null: ${String(completedNull)} }, canceledAt: { null: true } }) {
              nodes {${PROJECT_ISSUE_FIELDS}}
              pageInfo { hasNextPage endCursor }
            }
          }
        }`,
        { id: projectId, after },
      );
      const conn = pageData.project?.issues;
      for (const node of conn?.nodes ?? []) {
        if (node?.id && !collected.has(node.id)) collected.set(node.id, node);
      }
      hasNext = Boolean(conn?.pageInfo?.hasNextPage);
      after = conn?.pageInfo?.endCursor ?? null;
    }
    return [...collected.values()];
  }

  const [rawIssueNodes, rawDoneIssueNodes] = await Promise.all([
    collectAllIssuePages(project.issues, true),
    collectAllIssuePages(project.doneIssues, false),
  ]);

  const ignoredIdentifiers = new Set<string>();
  const issueNodes: IssueNode[] = [];
  for (const n of rawIssueNodes) {
    if (isIgnoredIssueState(n.state, n.canceledAt)) {
      ignoredIdentifiers.add(n.identifier);
    } else {
      issueNodes.push(n);
    }
  }

  const doneIssueNodes: IssueNode[] = [];
  for (const n of rawDoneIssueNodes) {
    if (isIgnoredIssueState(n.state, n.canceledAt)) {
      ignoredIdentifiers.add(n.identifier);
    } else {
      doneIssueNodes.push(n);
    }
  }
  const projectTargetDate = project.targetDate;

  // Effective due date: explicit dueDate, falling back to project's targetDate.
  // Returns { date, isImplicit } or null if no date can be derived at all.
  function effectiveDue(n: IssueNode): { date: string; isImplicit: boolean } | null {
    const dueDate = scheduleOf(n).dueDate;
    if (dueDate) return { date: dueDate, isImplicit: false };
    if (projectTargetDate) return { date: projectTargetDate, isImplicit: true };
    return null;
  }

  // Query 2: fetch relations and children for all scheduled/unscheduled issues (active + completed).
  // We want relation/child counts on every issue so dependencies and progress work across all tasks.
  // Also collect full metadata for cross-project related issues in the same query (zero extra requests).
  const issueIds = [...new Set([...issueNodes, ...doneIssueNodes].map((n) => n.id))];
  const localIssueUuids = new Set(issueIds);

  const relationsMap: Record<string, { blocks: string[]; blockedBy: string[] }> = {};
  const childrenMap: Record<string, { total: number; completed: number }> = {};

  interface ExternalCandidate {
    node: {
      id: string;
      identifier: string;
      title: string;
      description?: string | null;
      dueDate?: string | null;
      url?: string;
      priority?: number;
      completedAt?: string | null;
      canceledAt?: string | null;
      state?: { name?: string | null; type?: string | null } | null;
      assignee?: { id?: string; name: string } | null;
      team?: { id: string } | null;
      projectMilestone?: { id: string } | null;
      project?: { id: string; name: string; startDate?: string | null; targetDate?: string | null } | null;
    };
    blocksLocalIds: Set<string>;
    blockedByLocalIds: Set<string>;
  }
  const externalCandidates = new Map<string, ExternalCandidate>();

  const warnings: string[] = [];
  const addWarning = (msg: string) => {
    if (!warnings.includes(msg)) {
      warnings.push(msg);
      options?.onWarning?.(msg);
    }
  };

  if (issueIds.length > 0) {
    interface RelNode {
      type: string;
      relatedIssue?: {
        id?: string;
        identifier?: string | null;
        title?: string;
        description?: string | null;
        dueDate?: string | null;
        url?: string;
        priority?: number;
        completedAt?: string | null;
        canceledAt?: string | null;
        state?: IssueStateLike | null;
        assignee?: { id?: string; name: string } | null;
        team?: { id: string } | null;
        projectMilestone?: { id: string } | null;
        project?: { id: string; name: string; startDate?: string | null; targetDate?: string | null } | null;
      } | null;
    }
    interface ChildNode {
      id: string;
      completedAt: string | null;
      canceledAt?: string | null;
      state?: IssueStateLike | null;
    }
    interface RelConnection {
      nodes?: Array<RelNode | null>;
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
    }
    interface ChildConnection {
      nodes?: Array<ChildNode | null>;
      pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
    }

    const collectAllRelations = async (issueId: string, initial?: RelConnection | null): Promise<RelNode[]> => {
      const collected: RelNode[] = (initial?.nodes ?? []).filter((r): r is RelNode => r !== null);
      let hasNext = Boolean(initial?.pageInfo?.hasNextPage);
      let after = initial?.pageInfo?.endCursor ?? null;
      for (let page = 1; hasNext && after && page < ISSUE_DETAILS_MAX_PAGES; page++) {
        const pageData = await gql<{ issue?: { relations?: RelConnection } | null }>(
          apiKey,
          `query IssueRelationsPage($id: String!, $after: String!) {
            issue(id: $id) {
              relations(first: ${String(ISSUE_DETAILS_CHILD_PAGE_SIZE)}, after: $after) {
                nodes {
                  type
                  relatedIssue {${RELATED_ISSUE_FIELDS}}
                }
                pageInfo { hasNextPage endCursor }
              }
            }
          }`,
          { id: issueId, after },
        );
        const conn = pageData.issue?.relations;
        for (const r of conn?.nodes ?? []) {
          if (r) collected.push(r);
        }
        hasNext = Boolean(conn?.pageInfo?.hasNextPage);
        after = conn?.pageInfo?.endCursor ?? null;
      }
      return collected;
    };

    const collectAllChildren = async (issueId: string, initial?: ChildConnection | null): Promise<ChildNode[]> => {
      const collected = new Map<string, ChildNode>();
      for (const c of initial?.nodes ?? []) {
        if (c?.id && !collected.has(c.id)) collected.set(c.id, c);
      }
      let hasNext = Boolean(initial?.pageInfo?.hasNextPage);
      let after = initial?.pageInfo?.endCursor ?? null;
      for (let page = 1; hasNext && after && page < ISSUE_DETAILS_MAX_PAGES; page++) {
        const pageData = await gql<{ issue?: { children?: ChildConnection } | null }>(
          apiKey,
          `query IssueChildrenPage($id: String!, $after: String!) {
            issue(id: $id) {
              children(first: ${String(ISSUE_DETAILS_CHILD_PAGE_SIZE)}, after: $after) {
                nodes {${ISSUE_CHILD_FIELDS}}
                pageInfo { hasNextPage endCursor }
              }
            }
          }`,
          { id: issueId, after },
        );
        const conn = pageData.issue?.children;
        for (const c of conn?.nodes ?? []) {
          if (c?.id && !collected.has(c.id)) collected.set(c.id, c);
        }
        hasNext = Boolean(conn?.pageInfo?.hasNextPage);
        after = conn?.pageInfo?.endCursor ?? null;
      }
      return [...collected.values()];
    };

    for (let i = 0; i < issueIds.length; i += ISSUE_DETAILS_BATCH_SIZE) {
      const batchIds = issueIds.slice(i, i + ISSUE_DETAILS_BATCH_SIZE);
      try {
        const detailData = await gql<{
          issues?: {
            nodes?: Array<{
              id?: string;
              identifier?: string;
              relations?: RelConnection | null;
              children?: ChildConnection | null;
            } | null>;
          };
        }>(
          apiKey,
          `query($ids: [ID!]!) {
            issues(first: ${String(ISSUE_DETAILS_BATCH_SIZE)}, filter: { id: { in: $ids } }) {
              nodes {
                id
                identifier
                relations(first: ${String(ISSUE_DETAILS_CHILD_PAGE_SIZE)}) {
                  nodes {
                    type
                    relatedIssue {${RELATED_ISSUE_FIELDS}}
                  }
                  pageInfo { hasNextPage endCursor }
                }
                children(first: ${String(ISSUE_DETAILS_CHILD_PAGE_SIZE)}) {
                  nodes {${ISSUE_CHILD_FIELDS}}
                  pageInfo { hasNextPage endCursor }
                }
              }
            }
          }`,
          { ids: batchIds },
        );

        const issues = detailData.issues;

        for (const node of issues?.nodes ?? []) {
          if (!node?.id || !node.identifier) continue;
          const identifier = node.identifier;
          const [relations, rawChildren] = await Promise.all([
            collectAllRelations(node.id, node.relations),
            collectAllChildren(node.id, node.children),
          ]);

          const blocks: string[] = [];
          const blockedBy: string[] = [];
          for (const rel of relations) {
            const relType = rel.type.toLowerCase();
            if (relType === 'duplicate') {
              // Issue has an outgoing duplicate relation ("this issue is a duplicate of relatedIssue")
              ignoredIdentifiers.add(identifier);
              continue;
            }
            const related = rel.relatedIssue;
            if (!related?.identifier) continue;
            if (ignoredIdentifiers.has(related.identifier) || isIgnoredIssueState(related.state, related.canceledAt)) {
              ignoredIdentifiers.add(related.identifier);
              continue;
            }
            if (relType === 'blocks' && !blocks.includes(related.identifier)) {
              blocks.push(related.identifier);
            } else if (relType === 'blocked_by' && !blockedBy.includes(related.identifier)) {
              blockedBy.push(related.identifier);
            }

            if (
              (relType === 'blocks' || relType === 'blocked_by') &&
              related.id &&
              typeof related.title === 'string' &&
              !localIssueUuids.has(related.id) &&
              related.project?.id !== projectId
            ) {
              let entry = externalCandidates.get(related.id);
              if (!entry) {
                entry = {
                  node: {
                    id: related.id,
                    identifier: related.identifier,
                    title: related.title,
                    ...(related.description !== undefined ? { description: related.description } : {}),
                    ...(related.dueDate !== undefined ? { dueDate: related.dueDate } : {}),
                    ...(related.url !== undefined ? { url: related.url } : {}),
                    ...(related.priority !== undefined ? { priority: related.priority } : {}),
                    ...(related.completedAt !== undefined ? { completedAt: related.completedAt } : {}),
                    ...(related.canceledAt !== undefined ? { canceledAt: related.canceledAt } : {}),
                    ...(related.state !== undefined ? { state: related.state } : {}),
                    ...(related.assignee !== undefined ? { assignee: related.assignee } : {}),
                    ...(related.team !== undefined ? { team: related.team } : {}),
                    ...(related.projectMilestone !== undefined ? { projectMilestone: related.projectMilestone } : {}),
                    ...(related.project !== undefined ? { project: related.project } : {}),
                  },
                  blocksLocalIds: new Set<string>(),
                  blockedByLocalIds: new Set<string>(),
                };
                externalCandidates.set(related.id, entry);
              }
              if (relType === 'blocked_by') {
                // Local issue is blocked by this external issue -> external blocks local
                entry.blocksLocalIds.add(identifier);
              } else {
                // Local issue blocks this external issue -> external is blocked by local
                entry.blockedByLocalIds.add(identifier);
              }
            }
          }
          relationsMap[identifier] = { blocks, blockedBy };

          const children = rawChildren.filter((c) => !isIgnoredIssueState(c.state, c.canceledAt));
          childrenMap[identifier] = {
            total: children.length,
            completed: children.filter((c) => c.completedAt !== null).length,
          };
        }
      } catch {
        console.warn('Failed to fetch relations/children — continuing without them');
        addWarning('Some issue dependencies and sub-issue progress could not be loaded.');
      }
    }

    // Remove references to any issues discovered to be duplicates in Query 2
    if (ignoredIdentifiers.size > 0) {
      for (const rel of Object.values(relationsMap)) {
        rel.blocks = rel.blocks.filter((id) => !ignoredIdentifiers.has(id));
        rel.blockedBy = rel.blockedBy.filter((id) => !ignoredIdentifiers.has(id));
      }
      for (const [extUuid, entry] of externalCandidates.entries()) {
        if (ignoredIdentifiers.has(entry.node.identifier)) {
          externalCandidates.delete(extUuid);
          continue;
        }
        for (const ignoredId of ignoredIdentifiers) {
          entry.blocksLocalIds.delete(ignoredId);
          entry.blockedByLocalIds.delete(ignoredId);
        }
        if (entry.blocksLocalIds.size === 0 && entry.blockedByLocalIds.size === 0) {
          externalCandidates.delete(extUuid);
        }
      }
    }
  }

  const externalProjectMeta = new Map<
    string,
    { id: string; name: string; startDate: string | null; targetDate: string | null }
  >();
  for (const entry of externalCandidates.values()) {
    const p = entry.node.project;
    if (p?.id && p.id !== projectId && !externalProjectMeta.has(p.id)) {
      externalProjectMeta.set(p.id, {
        id: p.id,
        name: p.name,
        startDate: p.startDate ?? null,
        targetDate: p.targetDate ?? null,
      });
    }
  }

  const scheduleIds = [
    ...new Set([
      ...issueNodes.filter((n) => !ignoredIdentifiers.has(n.identifier)).map((n) => n.id),
      ...doneIssueNodes.filter((n) => !ignoredIdentifiers.has(n.identifier)).map((n) => n.id),
      ...[...externalCandidates.values()]
        .filter((e) => !ignoredIdentifiers.has(e.node.identifier))
        .map((e) => e.node.id),
    ]),
  ];
  const [scheduleSources, externalMilestonesByProject] = await Promise.all([
    scheduleIds.length > 0
      ? fetchScheduleSources(apiKey, scheduleIds, () => {
          addWarning('Some issue schedule start dates could not be loaded — showing fallback dates.');
        })
      : Promise.resolve(new Map<string, IssueScheduleSource>()),
    fetchExternalProjectMilestones(apiKey, [...externalProjectMeta.keys()], {
      onFailure: () => {
        addWarning('Some external project milestones could not be loaded.');
      },
    }),
  ]);

  function scheduleOf(n: { id: string; description?: string | null; dueDate?: string | null }): ResolvedSchedule {
    const source = scheduleSources.get(n.id);
    return resolveIssueSchedule({
      ...(n.description !== undefined ? { description: n.description } : {}),
      ...(n.dueDate !== undefined ? { dueDate: n.dueDate } : {}),
      ...(source?.issueUpdatedAt !== undefined ? { issueUpdatedAt: source.issueUpdatedAt } : {}),
      ...(source?.comment !== undefined ? { comment: source.comment } : {}),
    });
  }

  const activeIssueNodes =
    ignoredIdentifiers.size > 0 ? issueNodes.filter((n) => !ignoredIdentifiers.has(n.identifier)) : issueNodes;
  const activeDoneIssueNodes =
    ignoredIdentifiers.size > 0 ? doneIssueNodes.filter((n) => !ignoredIdentifiers.has(n.identifier)) : doneIssueNodes;

  const projectName = project.name;
  function mapNode(n: IssueNode, due: string, isDueImplicit: boolean): Task {
    const rel = relationsMap[n.identifier] || { blocks: [], blockedBy: [] };
    const ch = childrenMap[n.identifier] || { total: 0, completed: 0 };
    const progress = ch.total > 0 ? Math.round((ch.completed / ch.total) * 100) : 0;

    return {
      id: n.identifier,
      uuid: n.id,
      title: n.title,
      description: n.description || '',
      due,
      startDate: scheduleOf(n).startDate,
      url: n.url,
      priorityVal: n.priority,
      priority: PRIORITY_MAP[n.priority] || 'None',
      status: n.state?.name || '',
      statusType: n.state?.type || '',
      assignee: n.assignee?.name || 'Unassigned',
      assigneeId: n.assignee?.id ?? null,
      teamId: n.team?.id || '',
      blocks: rel.blocks,
      blockedBy: rel.blockedBy,
      progress,
      totalChildren: ch.total,
      completedChildren: ch.completed,
      ...(n.completedAt ? { completedAt: n.completedAt } : {}),
      ...(isDueImplicit ? { isDueImplicit: true } : {}),
      milestoneId: n.projectMilestone?.id ?? null,
      parentId: n.parent?.identifier ?? null,
      projectId,
      projectName,
    };
  }

  // Unify active scheduled issues and completed scheduled issues into a single tasks list
  // so completed work appears inline in context with remaining work.
  const tasks: Task[] = [];
  const unscheduledTasks: Task[] = [];
  const seenUuids = new Set<string>();

  for (const n of activeIssueNodes) {
    seenUuids.add(n.id);
    const eff = effectiveDue(n);
    if (eff) {
      tasks.push(mapNode(n, eff.date, eff.isImplicit));
    } else {
      // No date — show as unscheduled with a placeholder due date (today) so consumers
      // that need `due` can render. UI treats these specially via isDueImplicit & isUnscheduled.
      const today = new Date();
      const todayStr = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      unscheduledTasks.push({ ...mapNode(n, todayStr, true), isUnscheduled: true });
    }
  }

  for (const n of activeDoneIssueNodes) {
    if (seenUuids.has(n.id)) continue;
    const eff = effectiveDue(n);
    if (eff) {
      seenUuids.add(n.id);
      tasks.push(mapNode(n, eff.date, eff.isImplicit));
    }
  }

  const sortedTasks = sortTasks(tasks);
  unscheduledTasks.sort((a, b) => a.priorityVal - b.priorityVal || a.id.localeCompare(b.id));

  const today = new Date();
  const todayStr = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const externalTasks: Task[] = [];
  const externalUnscheduledTasks: Task[] = [];

  for (const entry of externalCandidates.values()) {
    const ext = entry.node;
    if (seenUuids.has(ext.id) || ignoredIdentifiers.has(ext.identifier)) continue;

    const extTargetDate = ext.project?.targetDate || null;
    const extSchedule = scheduleOf(ext);
    const due = extSchedule.dueDate || extTargetDate || todayStr;
    const isDueImplicit = !extSchedule.dueDate;
    const isUnscheduledExternal = !extSchedule.dueDate && !extTargetDate;
    const priorityVal = typeof ext.priority === 'number' ? ext.priority : 0;

    const extTask: Task = {
      id: ext.identifier,
      uuid: ext.id,
      title: ext.title,
      description: ext.description || '',
      due,
      startDate: extSchedule.startDate,
      url: ext.url || '',
      priorityVal,
      priority: PRIORITY_MAP[priorityVal] || 'None',
      status: ext.state?.name || '',
      statusType: ext.state?.type || '',
      assignee: ext.assignee?.name || 'Unassigned',
      assigneeId: ext.assignee?.id ?? null,
      teamId: ext.team?.id || '',
      blocks: [...entry.blocksLocalIds],
      blockedBy: [...entry.blockedByLocalIds],
      progress: 0,
      totalChildren: 0,
      completedChildren: 0,
      ...(ext.completedAt ? { completedAt: ext.completedAt } : {}),
      ...(isDueImplicit ? { isDueImplicit: true } : {}),
      milestoneId: ext.projectMilestone?.id ?? null,
      projectId: ext.project?.id ?? null,
      projectName: ext.project?.name || 'No Project',
      isExternal: true,
      ...(isUnscheduledExternal ? { isUnscheduledExternal: true } : {}),
    };

    if (isUnscheduledExternal) {
      externalUnscheduledTasks.push(extTask);
    } else {
      externalTasks.push(extTask);
    }
  }

  const sortedExternalTasks = sortTasks(externalTasks);
  externalUnscheduledTasks.sort((a, b) => a.priorityVal - b.priorityVal || a.id.localeCompare(b.id));

  const milestones: Milestone[] = mapMilestones(project.projectMilestones?.nodes);

  const externalProjects: ProjectSummary[] = [...externalProjectMeta.values()]
    .map((meta) => {
      const fetched = externalMilestonesByProject.get(meta.id);
      return {
        id: meta.id,
        name: meta.name,
        startDate: fetched?.startDate ?? meta.startDate,
        targetDate: fetched?.targetDate ?? meta.targetDate,
        milestones: fetched?.milestones ?? [],
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));

  return {
    projectName: project.name,
    projectStartDate: project.startDate ?? null,
    projectTargetDate: project.targetDate ?? null,
    tasks: sortedTasks,
    unscheduledTasks,
    externalTasks: sortedExternalTasks,
    externalUnscheduledTasks,
    milestones,
    externalProjects,
    warnings,
  };
}

export const ISSUE_BY_IDENTIFIER_QUERY = `query IssueByIdentifier($identifier: String!) {
  issue(id: $identifier) {
    id
    identifier
    title
    description
    dueDate
    updatedAt
    url
    priority
    completedAt
    canceledAt
    state { name type }
    assignee { id name }
    team { id }
    projectMilestone { id }
    parent { identifier }
    project {
      id
      name
      startDate
      targetDate
      projectMilestones(first: 100) {
        nodes {
          id
          name
          description
          targetDate
          sortOrder
          createdAt
          updatedAt
        }
      }
    }
    comments(first: 50, orderBy: updatedAt, filter: { body: { containsIgnoreCase: "${SCHEDULE_COMMENT_FILTER}" } }) {
      nodes { id body createdAt updatedAt }
    }
  }
}`;

interface IssueByIdentifierNode {
  id: string;
  identifier: string;
  title: string;
  description?: string | null;
  dueDate?: string | null;
  updatedAt?: string | null;
  url?: string | null;
  priority?: number | null;
  completedAt?: string | null;
  canceledAt?: string | null;
  state?: IssueStateLike | null;
  assignee?: { id?: string; name?: string | null } | null;
  team?: { id?: string } | null;
  projectMilestone?: { id?: string } | null;
  parent?: { identifier?: string } | null;
  project?: {
    id?: string | null;
    name?: string | null;
    startDate?: string | null;
    targetDate?: string | null;
    projectMilestones?: { nodes?: MilestoneNode[] } | null;
  } | null;
  comments?: { nodes?: ScheduleCommentNode[] } | null;
}

export async function fetchIssueByIdentifier(
  apiKey: string,
  identifier: string,
  currentProjectId: string | null,
): Promise<{ task: Task; projectSummary: ProjectSummary | null }> {
  const normalizedId = identifier.trim().toUpperCase();

  let data: { issue?: IssueByIdentifierNode | null };
  try {
    data = await gql<{ issue?: IssueByIdentifierNode | null }>(apiKey, ISSUE_BY_IDENTIFIER_QUERY, {
      identifier: normalizedId,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/entity not found|not found/i.test(message)) {
      throw new Error(`Issue ${normalizedId} not found`);
    }
    throw err;
  }

  const node = data.issue;
  if (!node) {
    throw new Error(`Issue ${normalizedId} not found`);
  }

  if (isIgnoredIssueState(node.state, node.canceledAt)) {
    throw new Error(`Issue ${node.identifier} is canceled or duplicate`);
  }

  const comment = pickScheduleComment(node.comments?.nodes ?? []);
  const schedule = resolveIssueSchedule({
    ...(node.description !== undefined ? { description: node.description } : {}),
    ...(node.dueDate !== undefined ? { dueDate: node.dueDate } : {}),
    ...(node.updatedAt !== undefined ? { issueUpdatedAt: node.updatedAt } : {}),
    comment,
  });

  const isLocal = Boolean(currentProjectId && node.project?.id === currentProjectId);
  const today = new Date();
  const todayStr = `${String(today.getFullYear())}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const projectTargetDate = node.project?.targetDate ?? null;
  const due = schedule.dueDate || projectTargetDate || todayStr;
  const isDueImplicit = !schedule.dueDate;
  const isUnscheduled = isLocal && !schedule.dueDate && !projectTargetDate;
  const isUnscheduledExternal = !isLocal && !schedule.dueDate && !projectTargetDate;
  const priorityVal = typeof node.priority === 'number' ? node.priority : 0;

  const task: Task = {
    id: node.identifier,
    uuid: node.id,
    title: node.title,
    description: node.description || '',
    due,
    startDate: schedule.startDate,
    url: node.url || '',
    priorityVal,
    priority: PRIORITY_MAP[priorityVal] || 'None',
    status: node.state?.name || '',
    statusType: node.state?.type || '',
    assignee: node.assignee?.name || 'Unassigned',
    assigneeId: node.assignee?.id ?? null,
    teamId: node.team?.id || '',
    blocks: [],
    blockedBy: [],
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
    ...(node.completedAt ? { completedAt: node.completedAt } : {}),
    ...(isDueImplicit ? { isDueImplicit: true } : {}),
    milestoneId: node.projectMilestone?.id ?? null,
    parentId: node.parent?.identifier ?? null,
    projectId: node.project?.id ?? null,
    projectName: node.project?.name || (isLocal ? '' : 'No Project'),
    ...(!isLocal ? { isExternal: true } : {}),
    ...(isUnscheduled ? { isUnscheduled: true } : {}),
    ...(isUnscheduledExternal ? { isUnscheduledExternal: true } : {}),
  };

  const projectSummary: ProjectSummary | null =
    !isLocal && node.project?.id
      ? {
          id: node.project.id,
          name: node.project.name || '',
          startDate: node.project.startDate ?? null,
          targetDate: node.project.targetDate ?? null,
          milestones: mapMilestones(node.project.projectMilestones?.nodes),
        }
      : null;

  return { task, projectSummary };
}

// ---- Mutations (with debouncing for drag operations) ----

// Schedule writes for the same issue are chained so concurrent updates (e.g. moving a bar changes both
// start and due date) each read the comment written by the previous one instead of creating duplicates.
const scheduleWriteQueues = new Map<string, Promise<unknown>>();

function enqueueScheduleWrite<T>(issueId: string, fn: () => Promise<T>): Promise<T> {
  const previous = scheduleWriteQueues.get(issueId) ?? Promise.resolve();
  const result = previous.then(fn, fn);
  const tail = result.catch(() => {});
  scheduleWriteQueues.set(issueId, tail);
  void tail.then(() => {
    if (scheduleWriteQueues.get(issueId) === tail) scheduleWriteQueues.delete(issueId);
  });
  return result;
}

/**
 * Write schedule dates to the issue's GanttSmart schedule comment (updated in place when one exists,
 * created otherwise). The date not being changed is preserved from the existing comment, native dueDate
 * or legacy description tag. A new due date is also written to Linear's native `dueDate`.
 */
function writeIssueSchedule(
  apiKey: string,
  issueId: string,
  patch: { startDate?: string | null; dueDate?: string | null },
): Promise<void> {
  return enqueueScheduleWrite(issueId, async () => {
    const data = await gql<{
      issue?: {
        description?: string | null;
        dueDate?: string | null;
        updatedAt?: string | null;
        comments?: { nodes?: ScheduleCommentNode[] } | null;
      } | null;
    }>(apiKey, ISSUE_SCHEDULE_QUERY, { id: issueId });
    const issue = data.issue;
    if (!issue) throw new Error('Linear issue not found.');

    const existing = pickScheduleComment(issue.comments?.nodes ?? []);
    const current = resolveIssueSchedule({
      ...(issue.description !== undefined ? { description: issue.description } : {}),
      ...(issue.dueDate !== undefined ? { dueDate: issue.dueDate } : {}),
      ...(issue.updatedAt !== undefined ? { issueUpdatedAt: issue.updatedAt } : {}),
      comment: existing,
    });

    const nextStartDate = patch.startDate !== undefined ? patch.startDate : current.startDate;
    const nextDueDate = patch.dueDate !== undefined ? patch.dueDate : current.dueDate;

    if (nextStartDate && nextDueDate && nextStartDate > nextDueDate) {
      throw new Error('Start date cannot be after due date.');
    }

    // Write the native dueDate before the comment so the comment is never older than the issue.
    if (patch.dueDate) {
      const res = await gql<{ issueUpdate?: { success?: boolean } }>(
        apiKey,
        `mutation($id: String!, $dueDate: TimelessDate!) {
          issueUpdate(id: $id, input: { dueDate: $dueDate }) {
            success
          }
        }`,
        { id: issueId, dueDate: patch.dueDate },
      );
      if (res.issueUpdate?.success === false) {
        throw new Error('Linear did not confirm issue due date update.');
      }
    } else if (patch.dueDate === null) {
      const res = await gql<{ issueUpdate?: { success?: boolean } }>(
        apiKey,
        `mutation($id: String!) {
          issueUpdate(id: $id, input: { dueDate: null }) {
            success
          }
        }`,
        { id: issueId },
      );
      if (res.issueUpdate?.success === false) {
        throw new Error('Linear did not confirm issue due date update.');
      }
    }

    // When clearing start date, strip any legacy start: ... tag from description so it cannot resurrect
    if (patch.startDate === null && issue.description && parseStartDate(issue.description)) {
      const description = stripStartDateFromDescription(issue.description);
      const res = await gql<{ issueUpdate?: { success?: boolean } }>(
        apiKey,
        `mutation($id: String!, $description: String!) {
          issueUpdate(id: $id, input: { description: $description }) {
            success
          }
        }`,
        { id: issueId, description },
      );
      if (res.issueUpdate?.success === false) {
        throw new Error('Linear did not confirm issue description update.');
      }
    }

    if (existing) {
      if (nextStartDate || nextDueDate) {
        const body = formatScheduleComment({
          startDate: nextStartDate,
          dueDate: nextDueDate,
        });

        const res = await gql<{ commentUpdate?: { success?: boolean } }>(
          apiKey,
          `mutation($commentId: String!, $body: String!) {
            commentUpdate(id: $commentId, input: { body: $body }) {
              success
            }
          }`,
          { commentId: existing.id, body },
        );
        if (res.commentUpdate?.success === false) {
          throw new Error('Linear did not confirm schedule comment update.');
        }
      } else {
        const res = await gql<{ commentDelete?: { success?: boolean } }>(
          apiKey,
          `mutation($id: String!) {
            commentDelete(id: $id) {
              success
            }
          }`,
          { id: existing.id },
        );
        if (res.commentDelete?.success === false) {
          throw new Error('Linear did not confirm schedule comment deletion.');
        }
      }
    } else if (nextStartDate || patch.dueDate) {
      const body = formatScheduleComment({
        startDate: nextStartDate,
        dueDate: nextDueDate,
      });

      const res = await gql<{ commentCreate?: { success?: boolean } }>(
        apiKey,
        `mutation($issueId: String!, $body: String!) {
          commentCreate(input: { issueId: $issueId, body: $body }) {
            success
          }
        }`,
        { issueId, body },
        { retryable: false },
      );
      if (res.commentCreate?.success === false) {
        throw new Error('Linear did not confirm schedule comment creation.');
      }
    }
  });
}

export async function updateIssueDueDate(apiKey: string, issueId: string, dueDate: string | null): Promise<void> {
  await debouncedApiCall(`due-${issueId}`, () => writeIssueSchedule(apiKey, issueId, { dueDate }));
}

export async function updateIssueStartDate(apiKey: string, issueId: string, startDate: string | null): Promise<void> {
  await debouncedApiCall(`start-${issueId}`, () => writeIssueSchedule(apiKey, issueId, { startDate }));
}

export async function updateIssueSchedule(
  apiKey: string,
  issueId: string,
  patch: { startDate?: string | null; dueDate?: string | null },
): Promise<void> {
  await debouncedApiCall(`schedule-${issueId}`, () => writeIssueSchedule(apiKey, issueId, patch));
}

/** Move a project milestone's target date (or pass null to clear it). Debounced — driven by dragging on the chart. */
export async function updateMilestoneTargetDate(
  apiKey: string,
  milestoneId: string,
  targetDate: string | null,
): Promise<void> {
  await debouncedApiCall(`milestone-${milestoneId}`, async () => {
    const data = await gql<{ projectMilestoneUpdate?: { success?: boolean } }>(
      apiKey,
      `mutation($id: String!, $targetDate: TimelessDate) {
        projectMilestoneUpdate(id: $id, input: { targetDate: $targetDate }) {
          success
        }
      }`,
      { id: milestoneId, targetDate },
    );
    if (data.projectMilestoneUpdate?.success === false) {
      throw new Error('Linear did not confirm milestone target date update.');
    }
  });
}

export async function updateIssueState(apiKey: string, issueId: string, stateId: string): Promise<void> {
  const data = await gql<{ issueUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $stateId: String!) {
      issueUpdate(id: $id, input: { stateId: $stateId }) {
        success
      }
    }`,
    { id: issueId, stateId },
  );
  if (data.issueUpdate?.success === false) {
    throw new Error('Linear did not confirm issue status update.');
  }
}

export async function updateIssueAssignee(apiKey: string, issueId: string, assigneeId: string | null): Promise<void> {
  const data = await gql<{ issueUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $assigneeId: String) {
      issueUpdate(id: $id, input: { assigneeId: $assigneeId }) {
        success
      }
    }`,
    { id: issueId, assigneeId },
  );
  if (data.issueUpdate?.success === false) {
    throw new Error('Linear did not confirm issue assignee update.');
  }
}

export async function updateIssueTitle(apiKey: string, issueId: string, title: string): Promise<void> {
  const trimmed = title.trim();
  if (!trimmed) throw new Error('Issue title cannot be empty.');
  const data = await gql<{ issueUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $title: String!) {
      issueUpdate(id: $id, input: { title: $title }) {
        success
      }
    }`,
    { id: issueId, title: trimmed },
  );
  if (data.issueUpdate?.success === false) {
    throw new Error('Linear did not confirm issue title update.');
  }
}

export async function updateIssuePriority(apiKey: string, issueId: string, priority: number): Promise<void> {
  if (!Number.isInteger(priority) || priority < 0 || priority > 4) {
    throw new Error('Priority must be an integer between 0 and 4.');
  }
  const data = await gql<{ issueUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $priority: Int!) {
      issueUpdate(id: $id, input: { priority: $priority }) {
        success
      }
    }`,
    { id: issueId, priority },
  );
  if (data.issueUpdate?.success === false) {
    throw new Error('Linear did not confirm issue priority update.');
  }
}

// ---- Project & Initiative Mutations ----

export interface ProjectSchedulePatch {
  startDate?: string | null;
  startDateResolution?: DateResolution | null;
  targetDate?: string | null;
  targetDateResolution?: DateResolution | null;
}

export const PROJECT_SCHEDULE_QUERY = `query ProjectSchedule($id: String!) {
  project(id: $id) {
    startDate
    targetDate
  }
}`;

function writeProjectSchedule(apiKey: string, projectId: string, patch: ProjectSchedulePatch): Promise<void> {
  return enqueueScheduleWrite(`project:${projectId}`, async () => {
    if (patch.startDate && patch.targetDate && patch.startDate > patch.targetDate) {
      throw new Error('Start date cannot be after target date.');
    }

    const needsExistingDates =
      (patch.startDate !== undefined) !== (patch.targetDate !== undefined) &&
      Boolean(patch.startDate || patch.targetDate);
    if (needsExistingDates) {
      const currentData = await gql<{ project?: { startDate?: string | null; targetDate?: string | null } | null }>(
        apiKey,
        PROJECT_SCHEDULE_QUERY,
        { id: projectId },
      );
      const project = currentData.project;
      if (project) {
        const nextStart = patch.startDate !== undefined ? patch.startDate : (project.startDate ?? null);
        const nextTarget = patch.targetDate !== undefined ? patch.targetDate : (project.targetDate ?? null);
        if (nextStart && nextTarget && nextStart > nextTarget) {
          throw new Error('Start date cannot be after target date.');
        }
      }
    }

    const input: Record<string, unknown> = {};
    if (patch.startDate !== undefined) {
      input['startDate'] = patch.startDate;
      input['startDateResolution'] = patch.startDateResolution !== undefined ? patch.startDateResolution : null;
    }
    if (patch.targetDate !== undefined) {
      input['targetDate'] = patch.targetDate;
      input['targetDateResolution'] = patch.targetDateResolution !== undefined ? patch.targetDateResolution : null;
    }
    if (Object.keys(input).length === 0) return;
    const data = await gql<{ projectUpdate?: { success?: boolean } }>(
      apiKey,
      `mutation($id: String!, $input: ProjectUpdateInput!) {
        projectUpdate(id: $id, input: $input) {
          success
        }
      }`,
      { id: projectId, input },
    );
    if (data.projectUpdate?.success === false) {
      throw new Error('Linear did not confirm project schedule update.');
    }
  });
}

const pendingProjectSchedulePatches = new Map<string, ProjectSchedulePatch>();

function mergeProjectSchedulePatch(
  prev: ProjectSchedulePatch | undefined,
  next: ProjectSchedulePatch,
): ProjectSchedulePatch {
  const merged: ProjectSchedulePatch = { ...prev, ...next };
  if (next.startDate !== undefined && !('startDateResolution' in next)) {
    delete merged.startDateResolution;
  }
  if (next.targetDate !== undefined && !('targetDateResolution' in next)) {
    delete merged.targetDateResolution;
  }
  return merged;
}

export async function updateProjectSchedule(
  apiKey: string,
  projectId: string,
  patch: ProjectSchedulePatch,
): Promise<void> {
  const key = `project:${projectId}`;
  const prev = debounceTimers.has(key) ? pendingProjectSchedulePatches.get(projectId) : undefined;
  const mergedPatch = mergeProjectSchedulePatch(prev, patch);
  pendingProjectSchedulePatches.set(projectId, mergedPatch);
  await debouncedApiCall(key, () => {
    const toWrite = pendingProjectSchedulePatches.get(projectId) ?? mergedPatch;
    pendingProjectSchedulePatches.delete(projectId);
    return writeProjectSchedule(apiKey, projectId, toWrite);
  });
}

export async function updateProjectTitle(apiKey: string, projectId: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Project name cannot be empty.');
  const data = await gql<{ projectUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $name: String!) {
      projectUpdate(id: $id, input: { name: $name }) {
        success
      }
    }`,
    { id: projectId, name: trimmed },
  );
  if (data.projectUpdate?.success === false) {
    throw new Error('Linear did not confirm project name update.');
  }
}

export async function updateProjectLead(apiKey: string, projectId: string, leadId: string | null): Promise<void> {
  const data = await gql<{ projectUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $leadId: String) {
      projectUpdate(id: $id, input: { leadId: $leadId }) {
        success
      }
    }`,
    { id: projectId, leadId },
  );
  if (data.projectUpdate?.success === false) {
    throw new Error('Linear did not confirm project lead update.');
  }
}

export async function updateProjectStatus(apiKey: string, projectId: string, statusId: string): Promise<void> {
  const trimmed = statusId.trim();
  if (!trimmed) throw new Error('Project status ID cannot be empty.');
  const data = await gql<{ projectUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $statusId: String!) {
      projectUpdate(id: $id, input: { statusId: $statusId }) {
        success
      }
    }`,
    { id: projectId, statusId: trimmed },
  );
  if (data.projectUpdate?.success === false) {
    throw new Error('Linear did not confirm project status update.');
  }
}

export async function updateProjectPriority(apiKey: string, projectId: string, priority: number): Promise<void> {
  if (!Number.isInteger(priority) || priority < 0 || priority > 4) {
    throw new Error('Priority must be an integer between 0 and 4.');
  }
  const data = await gql<{ projectUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $priority: Int!) {
      projectUpdate(id: $id, input: { priority: $priority }) {
        success
      }
    }`,
    { id: projectId, priority },
  );
  if (data.projectUpdate?.success === false) {
    throw new Error('Linear did not confirm project priority update.');
  }
}

export interface InitiativeSchedulePatch {
  startDate?: string | null;
  targetDate?: string | null;
  targetDateResolution?: DateResolution | null;
}

export const INITIATIVE_SCHEDULE_QUERY = `query InitiativeSchedule($id: String!) {
  initiative(id: $id) {
    content
    description
    targetDate
  }
}`;

function writeInitiativeSchedule(apiKey: string, initiativeId: string, patch: InitiativeSchedulePatch): Promise<void> {
  return enqueueScheduleWrite(`initiative:${initiativeId}`, async () => {
    const currentData = await gql<{
      initiative?: {
        content?: string | null;
        description?: string | null;
        targetDate?: string | null;
      } | null;
    }>(apiKey, INITIATIVE_SCHEDULE_QUERY, { id: initiativeId });
    const initiative = currentData.initiative;
    if (!initiative) throw new Error('Linear initiative not found.');

    const currentStart = parseInitiativeStartDate(initiative.content, initiative.description);
    const currentTarget = initiative.targetDate ?? null;
    const nextStart = patch.startDate !== undefined ? patch.startDate : currentStart;
    const nextTarget = patch.targetDate !== undefined ? patch.targetDate : currentTarget;

    if (nextStart && nextTarget && nextStart > nextTarget) {
      throw new Error('Start date cannot be after target date.');
    }

    const input: Record<string, unknown> = {};
    if (patch.targetDate !== undefined) {
      input['targetDate'] = patch.targetDate;
      input['targetDateResolution'] = patch.targetDateResolution !== undefined ? patch.targetDateResolution : null;
    }

    if (patch.startDate !== undefined) {
      const nextContent = upsertScheduleBlockInMarkdown(initiative.content, patch.startDate);
      if (nextContent !== null) {
        input['content'] = nextContent;
      }
      if (patch.startDate === null && initiative.description && parseStartDate(initiative.description)) {
        input['description'] = stripStartDateFromDescription(initiative.description);
      }
    }

    if (Object.keys(input).length === 0) return;

    const res = await gql<{ initiativeUpdate?: { success?: boolean } }>(
      apiKey,
      `mutation($id: String!, $input: InitiativeUpdateInput!) {
        initiativeUpdate(id: $id, input: $input) {
          success
        }
      }`,
      { id: initiativeId, input },
    );
    if (res.initiativeUpdate?.success === false) {
      throw new Error('Linear did not confirm initiative schedule update.');
    }
  });
}

const pendingInitiativeSchedulePatches = new Map<string, InitiativeSchedulePatch>();

function mergeInitiativeSchedulePatch(
  prev: InitiativeSchedulePatch | undefined,
  next: InitiativeSchedulePatch,
): InitiativeSchedulePatch {
  const merged: InitiativeSchedulePatch = { ...prev, ...next };
  if (next.targetDate !== undefined && !('targetDateResolution' in next)) {
    delete merged.targetDateResolution;
  }
  return merged;
}

export async function updateInitiativeSchedule(
  apiKey: string,
  initiativeId: string,
  patch: InitiativeSchedulePatch,
): Promise<void> {
  const key = `initiative:${initiativeId}`;
  const prev = debounceTimers.has(key) ? pendingInitiativeSchedulePatches.get(initiativeId) : undefined;
  const mergedPatch = mergeInitiativeSchedulePatch(prev, patch);
  pendingInitiativeSchedulePatches.set(initiativeId, mergedPatch);
  await debouncedApiCall(key, () => {
    const toWrite = pendingInitiativeSchedulePatches.get(initiativeId) ?? mergedPatch;
    pendingInitiativeSchedulePatches.delete(initiativeId);
    return writeInitiativeSchedule(apiKey, initiativeId, toWrite);
  });
}

export async function updateInitiativeTitle(apiKey: string, initiativeId: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Initiative name cannot be empty.');
  const data = await gql<{ initiativeUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $name: String!) {
      initiativeUpdate(id: $id, input: { name: $name }) {
        success
      }
    }`,
    { id: initiativeId, name: trimmed },
  );
  if (data.initiativeUpdate?.success === false) {
    throw new Error('Linear did not confirm initiative name update.');
  }
}

export async function updateInitiativeOwner(
  apiKey: string,
  initiativeId: string,
  ownerId: string | null,
): Promise<void> {
  const data = await gql<{ initiativeUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $ownerId: String) {
      initiativeUpdate(id: $id, input: { ownerId: $ownerId }) {
        success
      }
    }`,
    { id: initiativeId, ownerId },
  );
  if (data.initiativeUpdate?.success === false) {
    throw new Error('Linear did not confirm initiative owner update.');
  }
}

export async function updateInitiativeStatus(
  apiKey: string,
  initiativeId: string,
  status: InitiativeStatus,
): Promise<void> {
  const data = await gql<{ initiativeUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $status: InitiativeStatus!) {
      initiativeUpdate(id: $id, input: { status: $status }) {
        success
      }
    }`,
    { id: initiativeId, status },
  );
  if (data.initiativeUpdate?.success === false) {
    throw new Error('Linear did not confirm initiative status update.');
  }
}

export async function updateInitiativePriority(apiKey: string, initiativeId: string, priority: number): Promise<void> {
  if (!Number.isInteger(priority) || priority < 0 || priority > 4) {
    throw new Error('Priority must be an integer between 0 and 4.');
  }
  const data = await gql<{ initiativeUpdate?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!, $priority: Int!) {
      initiativeUpdate(id: $id, input: { priority: $priority }) {
        success
      }
    }`,
    { id: initiativeId, priority },
  );
  if (data.initiativeUpdate?.success === false) {
    throw new Error('Linear did not confirm initiative priority update.');
  }
}

const ASSIGNABLE_USERS_PAGE_SIZE = 100;
const ASSIGNABLE_USERS_MAX_PAGES = 5;
const WORKSPACE_USERS_KEY = '__workspace__';
const assignableUsersCache = new Map<string, Promise<AssignableUser[]>>();
let assignableUsersCacheToken: string | null = null;

interface UserNode {
  id: string;
  name?: string | null;
  displayName?: string | null;
  active?: boolean | null;
}

interface UserConnection {
  nodes?: UserNode[];
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
}

/** Drop deactivated users and sort by name; every query selects only scalar fields to stay far below Linear's complexity limit. */
function toAssignableUsers(nodes: UserNode[]): AssignableUser[] {
  const seen = new Set<string>();
  const users: AssignableUser[] = [];
  for (const n of nodes) {
    if (!n.id || n.active === false || seen.has(n.id)) continue;
    seen.add(n.id);
    const name = n.name || n.displayName || 'Unknown';
    users.push({ id: n.id, name, displayName: n.displayName || name });
  }
  return users.sort((a, b) => a.name.localeCompare(b.name));
}

async function fetchAssignableUsersUncached(apiKey: string, teamId: string): Promise<AssignableUser[]> {
  const nodes: UserNode[] = [];
  let after: string | null = null;
  for (let page = 0; page < ASSIGNABLE_USERS_MAX_PAGES; page++) {
    let connection: UserConnection | undefined;
    if (teamId) {
      const data: { team?: { members?: UserConnection } | null } = await gql(
        apiKey,
        `query($teamId: String!, $after: String) {
          team(id: $teamId) {
            members(first: ${String(ASSIGNABLE_USERS_PAGE_SIZE)}, after: $after) {
              nodes { id name displayName active }
              pageInfo { hasNextPage endCursor }
            }
          }
        }`,
        { teamId, after },
      );
      connection = data.team?.members;
    } else {
      const data: { users?: UserConnection } = await gql(
        apiKey,
        `query($after: String) {
          users(first: ${String(ASSIGNABLE_USERS_PAGE_SIZE)}, after: $after, filter: { active: { eq: true } }) {
            nodes { id name displayName active }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        { after },
      );
      connection = data.users;
    }
    nodes.push(...(connection?.nodes ?? []));
    const next: string | null | undefined = connection?.pageInfo?.endCursor;
    if (!connection?.pageInfo?.hasNextPage || !next) break;
    after = next;
  }
  return toAssignableUsers(nodes);
}

/**
 * Active users that can be assigned to an issue: the members of the issue's team, or all active
 * workspace users when the team is unknown. Cached per team for the session; failures are not cached.
 * The cache belongs to one token, so switching workspaces in the same tab never shows a stale list.
 */
export function fetchAssignableUsers(apiKey: string, teamId: string): Promise<AssignableUser[]> {
  if (assignableUsersCacheToken !== apiKey) {
    assignableUsersCache.clear();
    assignableUsersCacheToken = apiKey;
  }
  const key = teamId || WORKSPACE_USERS_KEY;
  const cached = assignableUsersCache.get(key);
  if (cached) return cached;
  const request: Promise<AssignableUser[]> = fetchAssignableUsersUncached(apiKey, teamId).catch((e: unknown) => {
    if (assignableUsersCache.get(key) === request) assignableUsersCache.delete(key);
    throw e;
  });
  assignableUsersCache.set(key, request);
  return request;
}

export function clearAssignableUsersCache(): void {
  assignableUsersCache.clear();
  assignableUsersCacheToken = null;
}

export async function createIssueRelation(apiKey: string, issueId: string, relatedIssueId: string): Promise<void> {
  const data = await gql<{ issueRelationCreate?: { success?: boolean } }>(
    apiKey,
    `mutation($issueId: String!, $relatedIssueId: String!) {
      issueRelationCreate(input: { issueId: $issueId, relatedIssueId: $relatedIssueId, type: blocks }) {
        success
      }
    }`,
    { issueId, relatedIssueId },
    { retryable: false },
  );
  if (data.issueRelationCreate?.success === false) {
    throw new Error('Linear did not confirm issue relation creation.');
  }
}

const REMOVE_RELATION_PAGE_SIZE = 50;
const REMOVE_RELATION_MAX_PAGES = 20;

export async function removeIssueRelation(apiKey: string, issueId: string, relatedIssueId: string): Promise<void> {
  interface RelationRow {
    id?: string | null;
    type?: string | null;
    relatedIssue?: { id?: string | null } | null;
  }
  interface RelationConn {
    nodes?: Array<RelationRow | null>;
    pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  }

  let relationId: string | null = null;
  let after: string | null = null;

  for (let page = 0; page < REMOVE_RELATION_MAX_PAGES; page++) {
    const data: { issue?: { relations?: RelationConn | null } | null } = await gql(
      apiKey,
      `query($id: String!, $after: String) {
        issue(id: $id) {
          relations(first: ${String(REMOVE_RELATION_PAGE_SIZE)}, after: $after) {
            nodes {
              id
              type
              relatedIssue { id }
            }
            pageInfo { hasNextPage endCursor }
          }
        }
      }`,
      { id: issueId, after },
    );

    const issue = data.issue;
    if (!issue?.relations) return;

    const match = (issue.relations.nodes ?? []).find(
      (r) => r?.type?.toLowerCase() === 'blocks' && r.relatedIssue?.id === relatedIssueId,
    );
    if (match?.id) {
      relationId = match.id;
      break;
    }

    const next = issue.relations.pageInfo?.endCursor;
    if (!issue.relations.pageInfo?.hasNextPage || !next) break;
    after = next;
  }

  if (!relationId) return;

  const delData = await gql<{ issueRelationDelete?: { success?: boolean } }>(
    apiKey,
    `mutation($id: String!) {
      issueRelationDelete(id: $id) { success }
    }`,
    { id: relationId },
  );
  if (delData.issueRelationDelete?.success === false) {
    throw new Error('Linear did not confirm issue relation deletion.');
  }
}

export async function fetchWorkflowStates(apiKey: string, teamId: string): Promise<WorkflowState[]> {
  const data = await gql<{ workflowStates?: { nodes?: WorkflowState[] } }>(
    apiKey,
    `query($teamId: ID!) {
      workflowStates(first: 100, filter: { team: { id: { eq: $teamId } } }) {
        nodes {
          id
          name
          type
          position
        }
      }
    }`,
    { teamId },
  );
  const states = data.workflowStates?.nodes ?? [];
  return [...states].sort((a, b) => a.position - b.position);
}

// ---- Feedback issue creation ----

interface FeedbackLabelNode {
  id: string;
  name: string;
  isGroup?: boolean;
  team?: { id: string } | null;
}

interface FeedbackTeamNode {
  id: string;
  key: string;
  name: string;
  labels?: { nodes: FeedbackLabelNode[] } | null;
}

interface FeedbackProjectNode {
  id: string;
  name: string;
  url?: string | null;
  slugId?: string | null;
  teams?: { nodes: FeedbackTeamNode[] } | null;
}

export interface FeedbackTarget {
  teamId: string;
  teamKey: string;
  teamName: string;
  projectId: string;
  projectName: string;
  projectUrl: string;
  labelIds: Record<FeedbackType, string | undefined>;
}

export interface CreatedLinearIssue {
  id: string;
  identifier: string;
  title: string;
  url: string;
}

export class FeedbackTargetNotFoundError extends Error {
  readonly code = 'FEEDBACK_TARGET_NOT_FOUND';
  constructor(message: string) {
    super(message);
    this.name = 'FeedbackTargetNotFoundError';
  }
}

function normalizeUrl(url: string | null | undefined): string {
  return (url || '').trim().replace(/\/+$/, '').toLowerCase();
}

export const FEEDBACK_TARGET_QUERY = `query FeedbackTarget {
  projects(first: 100) {
    nodes {
      id
      name
      url
      slugId
      teams(first: 20) {
        nodes {
          id
          key
          name
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
  teams(first: 100) {
    nodes {
      id
      key
      name
    }
  }
  issueLabels(
    first: 100
    filter: {
      or: [
        { name: { eqIgnoreCase: "feature" } }
        { name: { eqIgnoreCase: "bug" } }
      ]
    }
  ) {
    nodes {
      id
      name
      isGroup
      team {
        id
      }
    }
  }
}`;

const FEEDBACK_PROJECTS_PAGE_QUERY = `query FeedbackProjectsPage($after: String!) {
  projects(first: 100, after: $after) {
    nodes {
      id
      name
      url
      slugId
      teams(first: 20) {
        nodes {
          id
          key
          name
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}`;

interface FeedbackProjectConnection {
  nodes?: FeedbackProjectNode[];
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
}

export async function resolveFeedbackTarget(apiKey: string, env?: FeedbackEnv): Promise<FeedbackTarget> {
  const config = getFeedbackConfig(env);
  const data = await gql<{
    projects?: FeedbackProjectConnection;
    teams?: { nodes?: FeedbackTeamNode[] };
    issueLabels?: { nodes?: FeedbackLabelNode[] };
  }>(apiKey, FEEDBACK_TARGET_QUERY);

  const projectsById = new Map<string, FeedbackProjectNode>();
  const addProjects = (nodes: Array<FeedbackProjectNode | null> | undefined) => {
    for (const p of nodes ?? []) {
      if (p?.id && !projectsById.has(p.id)) projectsById.set(p.id, p);
    }
  };
  const firstProjectsConn = data.projects;
  addProjects(firstProjectsConn?.nodes);

  let hasNext = Boolean(firstProjectsConn?.pageInfo?.hasNextPage);
  let after = firstProjectsConn?.pageInfo?.endCursor ?? null;
  for (let page = 1; hasNext && after && page < PROJECTS_MAX_PAGES; page++) {
    const pageData = await gql<{ projects?: FeedbackProjectConnection }>(apiKey, FEEDBACK_PROJECTS_PAGE_QUERY, {
      after,
    });
    const conn = pageData.projects;
    addProjects(conn?.nodes);
    hasNext = Boolean(conn?.pageInfo?.hasNextPage);
    after = conn?.pageInfo?.endCursor ?? null;
  }

  const projects = [...projectsById.values()];
  const allTeams = data.teams?.nodes ?? [];
  const issueLabels = data.issueLabels?.nodes ?? [];

  const targetUrlNorm = normalizeUrl(config.projectUrl);
  const targetNameNorm = config.projectName.trim().toLowerCase();

  const findByName = (name: string) =>
    projects.find((p) => p.name.trim().toLowerCase() === name) ??
    projects.find((p) => p.name.trim().toLowerCase() === 'ganttsmart');

  let project: FeedbackProjectNode | undefined;
  const projectSlug = config.projectSlug;
  if (config.hasCustomProjectUrl) {
    project =
      projects.find((p) => p.url && normalizeUrl(p.url) === targetUrlNorm) ??
      (config.projectSlugId ? projects.find((p) => p.slugId === config.projectSlugId) : undefined) ??
      (projectSlug ? projects.find((p) => normalizeUrl(p.url).endsWith(`/${projectSlug.toLowerCase()}`)) : undefined) ??
      findByName(targetNameNorm);
  } else {
    project =
      projects.find((p) => p.name.trim().toLowerCase() === 'ganttsmart') ??
      (config.projectSlugId ? projects.find((p) => p.slugId === config.projectSlugId) : undefined) ??
      projects.find((p) => normalizeUrl(p.url) === targetUrlNorm);
  }

  if (!project) {
    throw new FeedbackTargetNotFoundError(
      `Could not find the "${config.projectName}" project in your connected Linear workspace.`,
    );
  }

  const projectTeams: FeedbackTeamNode[] = project.teams?.nodes ?? [];
  const targetTeamKey = config.teamKey.trim().toUpperCase();

  const team =
    projectTeams.find((t) => t.key.trim().toUpperCase() === targetTeamKey) ??
    allTeams.find((t) => t.key.trim().toUpperCase() === targetTeamKey) ??
    projectTeams[0];

  if (!team) {
    throw new FeedbackTargetNotFoundError(`Could not find team "${config.teamKey}" for project "${project.name}".`);
  }

  // Prefer team-scoped labels over workspace-wide labels, excluding label groups
  const fullTeam = allTeams.find((t) => t.id === team.id);
  const teamLabels = [
    ...(team.labels?.nodes ?? []),
    ...(fullTeam?.labels?.nodes ?? []),
    ...issueLabels.filter((l) => l.team?.id === team.id),
    ...issueLabels.filter((l) => !l.team),
  ].filter((l) => !l.isGroup);

  const findLabelId = (name: string): string | undefined =>
    teamLabels.find((l) => l.name.trim().toLowerCase() === name)?.id;

  return {
    teamId: team.id,
    teamKey: team.key,
    teamName: team.name,
    projectId: project.id,
    projectName: project.name,
    projectUrl: project.url || config.projectUrl,
    labelIds: {
      feature: findLabelId('feature'),
      bug: findLabelId('bug'),
    },
  };
}

export async function createFeedbackIssue({
  apiKey,
  type,
  title,
  description,
  env,
}: {
  apiKey: string;
  type: FeedbackType;
  title: string;
  description: string;
  env?: FeedbackEnv;
}): Promise<CreatedLinearIssue> {
  const trimmedTitle = title.trim();
  if (!trimmedTitle) {
    throw new Error('Title is required');
  }

  const target = await resolveFeedbackTarget(apiKey, env);
  const labelId = target.labelIds[type];

  const input: {
    teamId: string;
    title: string;
    projectId: string;
    description?: string;
    labelIds?: string[];
  } = {
    teamId: target.teamId,
    title: trimmedTitle,
    projectId: target.projectId,
  };

  const trimmedDesc = description.trim();
  if (trimmedDesc) {
    input.description = trimmedDesc;
  }
  if (labelId) {
    input.labelIds = [labelId];
  }

  const data = await gql<{
    issueCreate?: {
      success?: boolean;
      issue?: CreatedLinearIssue | null;
    };
  }>(
    apiKey,
    `mutation CreateFeedbackIssue($input: IssueCreateInput!) {
      issueCreate(input: $input) {
        success
        issue {
          id
          identifier
          title
          url
        }
      }
    }`,
    { input },
    { retryable: false },
  );

  const payload = data.issueCreate;

  if (!payload?.success || !payload.issue) {
    throw new Error('Linear did not confirm issue creation.');
  }

  return payload.issue;
}

// ---- Linear project external resource links ----

export const GANTT_LINK_LABEL = 'Open in GanttSmart';

export interface ProjectExternalLink {
  id: string;
  label: string;
  url: string;
  archivedAt: string | null;
}

export interface ProjectLinearMetadata {
  url: string | null;
  externalLinks: ProjectExternalLink[];
}

function normalizeLinkUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    return new URL(trimmed).toString();
  } catch {
    return trimmed;
  }
}

/** Find an active (non-archived) external link pointing to the same URL. */
export function findActiveExternalLink(
  links: ProjectExternalLink[],
  targetUrl: string,
): ProjectExternalLink | undefined {
  const normalizedTarget = normalizeLinkUrl(targetUrl);
  return links.find((link) => link.archivedAt == null && normalizeLinkUrl(link.url) === normalizedTarget);
}

/** Fetch a Linear project or initiative's URL and active external resource links. */
export async function fetchEntityExternalLinks(
  apiKey: string,
  target: { kind: 'project' | 'initiative'; id: string },
): Promise<ProjectLinearMetadata> {
  const field = target.kind === 'initiative' ? 'initiative' : 'project';
  const queryName = target.kind === 'initiative' ? 'InitiativeExternalLinks' : 'ProjectExternalLinks';
  interface ExternalLinksEntity {
    url?: string | null;
    externalLinks?: { nodes?: Array<ProjectExternalLink | null> } | null;
  }
  const data = await gql<Record<string, ExternalLinksEntity | null | undefined>>(
    apiKey,
    `query ${queryName}($id: String!) {
      ${field}(id: $id) {
        url
        externalLinks {
          nodes {
            id
            label
            url
            archivedAt
          }
        }
      }
    }`,
    { id: target.id },
  );

  const entity = data[field] ?? null;

  const nodes = entity?.externalLinks?.nodes ?? [];
  return {
    url: typeof entity?.url === 'string' && entity.url ? entity.url : null,
    externalLinks: nodes.filter((link): link is ProjectExternalLink => link !== null && link.archivedAt == null),
  };
}

/** Fetch a Linear project's URL and active external resource links. */
export function fetchProjectExternalLinks(apiKey: string, projectId: string): Promise<ProjectLinearMetadata> {
  return fetchEntityExternalLinks(apiKey, { kind: 'project', id: projectId });
}

/**
 * Create an "Open in GanttSmart" external link on a Linear project or initiative pointing to
 * `${origin}/app?project=${id}` or `${origin}/app?initiative=${id}`.
 */
export async function createEntityExternalLink(
  apiKey: string,
  target: { kind: 'project' | 'initiative'; id: string },
  origin: string,
  options?: { label?: string; existingLinks?: ProjectExternalLink[]; projectUrl?: string | null },
): Promise<{ link: ProjectExternalLink; created: boolean; projectUrl: string | null }> {
  const label = options?.label ?? GANTT_LINK_LABEL;
  const targetUrl =
    target.kind === 'project' ? buildProjectDeepLink(origin, target.id) : buildEntityDeepLink(origin, target);

  let projectUrl: string | null = options?.projectUrl ?? null;
  let linksToCheck = options?.existingLinks;

  if (!linksToCheck) {
    const meta = await fetchEntityExternalLinks(apiKey, target);
    projectUrl = meta.url;
    linksToCheck = meta.externalLinks;
  }

  const existing = findActiveExternalLink(linksToCheck, targetUrl);
  if (existing) {
    return { link: existing, created: false, projectUrl };
  }

  const input =
    target.kind === 'initiative'
      ? { initiativeId: target.id, url: targetUrl, label }
      : { projectId: target.id, url: targetUrl, label };

  const data = await gql<{
    entityExternalLinkCreate?: {
      success?: boolean;
      entityExternalLink?: { id: string; label: string; url: string } | null;
    } | null;
  }>(
    apiKey,
    `mutation($input: EntityExternalLinkCreateInput!) {
      entityExternalLinkCreate(input: $input) {
        success
        entityExternalLink {
          id
          label
          url
        }
      }
    }`,
    { input },
    { retryable: false },
  );

  const res = data.entityExternalLinkCreate;

  if (!res?.success || !res.entityExternalLink) {
    throw new Error(`Could not create external link on Linear ${target.kind}`);
  }

  return {
    link: {
      id: res.entityExternalLink.id,
      label: res.entityExternalLink.label,
      url: res.entityExternalLink.url,
      archivedAt: null,
    },
    created: true,
    projectUrl,
  };
}

/**
 * Create an "Open in GanttSmart" external link on a Linear project pointing to
 * `${origin}/app?project=${projectId}`. Avoids creating a duplicate if an active
 * link with the same URL already exists.
 */
export function createProjectExternalLink(
  apiKey: string,
  projectId: string,
  origin: string,
  options?: { label?: string; existingLinks?: ProjectExternalLink[]; projectUrl?: string | null },
): Promise<{ link: ProjectExternalLink; created: boolean; projectUrl: string | null }> {
  return createEntityExternalLink(apiKey, { kind: 'project', id: projectId }, origin, options);
}
