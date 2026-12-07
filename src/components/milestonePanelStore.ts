import type { Milestone, Task } from '@/types';
import { clearPendingDetailPanelOpen } from './detailPanelStore';

export interface OpenMilestonePanelOptions {
  isExternal?: boolean;
}

export interface MilestonePanelEntry {
  milestone: Milestone;
  isExternal: boolean;
}

export type MilestoneDateHandler = (milestoneId: string, targetDate: string) => Promise<boolean | undefined>;

let globalOpenPanel: ((milestone: Milestone, issues: Task[], options?: OpenMilestonePanelOptions) => void) | null =
  null;
let globalClosePanel: (() => void) | null = null;
let hostCount = 0;
let hostFailed = false;
let globalHostErrorHandler: (() => void) | null = null;
let pendingOpen: { milestone: Milestone; issues: Task[]; options?: OpenMilestonePanelOptions } | null = null;
let globalUpdateDate: MilestoneDateHandler | null = null;
let globalMilestoneMap: Map<string, MilestonePanelEntry> = new Map();
let globalTasksByMilestone: Map<string, Task[]> = new Map();
let globalTaskMapLoaded = false;
let globalAllowExternalEdits = false;
let globalCancelDetailTimer: (() => void) | null = null;
const contextListeners = new Set<() => void>();

function notifyContextListeners() {
  for (const listener of contextListeners) listener();
}

export function subscribeMilestonePanelContext(listener: () => void): () => void {
  contextListeners.add(listener);
  return () => contextListeners.delete(listener);
}

export function mountMilestonePanelHost(): () => void {
  hostCount += 1;
  hostFailed = false;
  let mounted = true;
  return () => {
    if (!mounted) return;
    mounted = false;
    hostCount = Math.max(0, hostCount - 1);
    if (hostCount === 0) {
      pendingOpen = null;
    }
  };
}

export function resetMilestonePanelHost(options?: { failed?: boolean }): void {
  hostCount = 0;
  pendingOpen = null;
  globalOpenPanel = null;
  globalClosePanel = null;
  hostFailed = Boolean(options?.failed);
}

export function setMilestonePanelHostErrorHandler(handler: (() => void) | null): void {
  globalHostErrorHandler = handler;
}

export function registerMilestonePanelHandlers(
  open: ((milestone: Milestone, issues: Task[], options?: OpenMilestonePanelOptions) => void) | null,
  close: (() => void) | null,
): void {
  globalOpenPanel = open;
  globalClosePanel = close;
  if (open) {
    hostFailed = false;
  }
  if (open && pendingOpen) {
    const queued = pendingOpen;
    pendingOpen = null;
    if (queued.options !== undefined) {
      open(queued.milestone, queued.issues, queued.options);
    } else {
      open(queued.milestone, queued.issues);
    }
  }
}

export function registerMilestoneDetailTimerCancel(cancel: (() => void) | null): void {
  globalCancelDetailTimer = cancel;
}

export function cancelPendingMilestoneToDetailTimer(): void {
  globalCancelDetailTimer?.();
}

export function clearPendingMilestonePanelOpen(): void {
  pendingOpen = null;
}

export function openMilestonePanel(
  milestone: Milestone,
  issues: Task[] = [],
  options?: OpenMilestonePanelOptions,
): void {
  clearPendingDetailPanelOpen();
  cancelPendingMilestoneToDetailTimer();
  if (globalOpenPanel) {
    if (options !== undefined) {
      globalOpenPanel(milestone, issues, options);
    } else {
      globalOpenPanel(milestone, issues);
    }
  } else if (hostCount > 0) {
    pendingOpen = { milestone, issues, ...(options !== undefined ? { options } : {}) };
  } else if (hostFailed) {
    globalHostErrorHandler?.();
  }
}

export function closeMilestonePanel(): void {
  pendingOpen = null;
  cancelPendingMilestoneToDetailTimer();
  globalClosePanel?.();
}

export function setMilestonePanelMilestoneMap(entries: MilestonePanelEntry[]): void {
  const map = new Map<string, MilestonePanelEntry>();
  for (const entry of entries) {
    map.set(entry.milestone.id, entry);
  }
  globalMilestoneMap = map;
  notifyContextListeners();
}

export function getMilestonePanelEntry(milestoneId: string): MilestonePanelEntry | undefined {
  return globalMilestoneMap.get(milestoneId);
}

export function setMilestonePanelTasks(tasks: Task[] | null): void {
  if (tasks === null) {
    globalTaskMapLoaded = false;
    globalTasksByMilestone = new Map();
    notifyContextListeners();
    return;
  }
  const map = new Map<string, Task[]>();
  const seen = new Set<string>();
  for (const t of tasks) {
    if (!t.milestoneId || seen.has(t.uuid)) continue;
    seen.add(t.uuid);
    let list = map.get(t.milestoneId);
    if (!list) {
      list = [];
      map.set(t.milestoneId, list);
    }
    list.push(t);
  }
  globalTaskMapLoaded = true;
  globalTasksByMilestone = map;
  notifyContextListeners();
}

export function getMilestonePanelIssues(milestoneId: string): Task[] | null {
  if (!globalTaskMapLoaded) return null;
  return globalTasksByMilestone.get(milestoneId) ?? [];
}

export function setMilestonePanelExternalEditState(allow: boolean): void {
  globalAllowExternalEdits = allow;
  notifyContextListeners();
}

export function getMilestonePanelExternalEditState(): { allowExternalEdits: boolean } {
  return { allowExternalEdits: globalAllowExternalEdits };
}

/** Register the handler used by the panel's date picker. Pass null for read-only views. */
export function setMilestoneDateHandler(handler: MilestoneDateHandler | null): void {
  globalUpdateDate = handler;
  notifyContextListeners();
}

export function getMilestoneDateHandler(): MilestoneDateHandler | null {
  return globalUpdateDate;
}
