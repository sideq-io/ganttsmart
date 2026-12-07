import type { ActiveScope, DayOff, DetailPanelItem, InitiativeNode, ProjectNode, Task } from '@/types';
import { cancelPendingMilestoneToDetailTimer, clearPendingMilestonePanelOpen } from './milestonePanelStore';

export type { DetailPanelItem };

let globalOpenPanel: ((item: DetailPanelItem) => void) | null = null;
let globalClosePanel: (() => void) | null = null;
let hostCount = 0;
let hostFailed = false;
let globalHostErrorHandler: (() => void) | null = null;
let pendingOpenItem: DetailPanelItem | null = null;
let globalRemoveRelation: ((sourceId: string, targetId: string) => Promise<void>) | null = null;
let globalTaskMap: Map<string, Task> = new Map();
let globalProjectMap: Map<string, ProjectNode> = new Map();
let globalInitiativeMap: Map<string, InitiativeNode> = new Map();
let globalSelectProject: ((projectId: string) => void) | null = null;
let globalSelectScope: ((scope: ActiveScope) => void) | null = null;
let globalDaysOff: DayOff[] = [];
let globalAllowExternalEdits = false;
let globalToggleExternalEdits: ((allow: boolean) => void) | null = null;
const contextListeners = new Set<() => void>();

function notifyContextListeners() {
  for (const listener of contextListeners) listener();
}

export function subscribeDetailPanelContext(listener: () => void): () => void {
  contextListeners.add(listener);
  return () => contextListeners.delete(listener);
}

export function mountDetailPanelHost(): () => void {
  hostCount += 1;
  hostFailed = false;
  let mounted = true;
  return () => {
    if (!mounted) return;
    mounted = false;
    hostCount = Math.max(0, hostCount - 1);
    if (hostCount === 0) {
      pendingOpenItem = null;
    }
  };
}

export function resetDetailPanelHost(options?: { failed?: boolean }): void {
  hostCount = 0;
  pendingOpenItem = null;
  globalOpenPanel = null;
  globalClosePanel = null;
  hostFailed = Boolean(options?.failed);
}

export function setDetailPanelHostErrorHandler(handler: (() => void) | null): void {
  globalHostErrorHandler = handler;
}

export function registerDetailPanelHandlers(
  open: ((item: DetailPanelItem) => void) | null,
  close: (() => void) | null,
): void {
  globalOpenPanel = open;
  globalClosePanel = close;
  if (open) {
    hostFailed = false;
  }
  if (open && pendingOpenItem) {
    const queued = pendingOpenItem;
    pendingOpenItem = null;
    open(queued);
  }
}

export function setDetailPanelTaskMap(tasks: Task[]): void {
  const map = new Map<string, Task>();
  for (const t of tasks) {
    map.set(t.id, t);
  }
  globalTaskMap = map;
  notifyContextListeners();
}

export function getDetailPanelTask(id: string): Task | undefined {
  return globalTaskMap.get(id);
}

export function setDetailPanelProjectMap(projects: ProjectNode[]): void {
  const map = new Map<string, ProjectNode>();
  for (const p of projects) {
    map.set(p.id, p);
  }
  globalProjectMap = map;
  notifyContextListeners();
}

export function getDetailPanelProject(id: string): ProjectNode | undefined {
  return globalProjectMap.get(id);
}

export function setDetailPanelInitiativeMap(initiatives: InitiativeNode[]): void {
  const map = new Map<string, InitiativeNode>();
  for (const i of initiatives) {
    map.set(i.id, i);
  }
  globalInitiativeMap = map;
  notifyContextListeners();
}

export function getDetailPanelInitiative(id: string): InitiativeNode | undefined {
  return globalInitiativeMap.get(id);
}

export function getDetailPanelAllTasks(): Task[] {
  return [...globalTaskMap.values()];
}

export function getDetailPanelAllProjects(): ProjectNode[] {
  return [...globalProjectMap.values()];
}

export function getDetailPanelAllInitiatives(): InitiativeNode[] {
  return [...globalInitiativeMap.values()];
}

export function setDetailPanelProjectSelectHandler(handler: ((projectId: string) => void) | null): void {
  globalSelectProject = handler;
  notifyContextListeners();
}

export function getDetailPanelProjectSelectHandler(): ((projectId: string) => void) | null {
  return globalSelectProject;
}

export function setDetailPanelScopeSelectHandler(handler: ((scope: ActiveScope) => void) | null): void {
  globalSelectScope = handler;
  notifyContextListeners();
}

export function getDetailPanelScopeSelectHandler(): ((scope: ActiveScope) => void) | null {
  return globalSelectScope;
}

export function setDetailPanelExternalEditState(allow: boolean, toggle: ((allow: boolean) => void) | null): void {
  globalAllowExternalEdits = allow;
  globalToggleExternalEdits = toggle;
  notifyContextListeners();
}

export function getDetailPanelExternalEditState(): {
  allowExternalEdits: boolean;
  onToggleExternalEdits: ((allow: boolean) => void) | null;
} {
  return {
    allowExternalEdits: globalAllowExternalEdits,
    onToggleExternalEdits: globalToggleExternalEdits,
  };
}

export function setDetailPanelDaysOff(entries: DayOff[]): void {
  globalDaysOff = entries;
  notifyContextListeners();
}

export function getDetailPanelDaysOff(): DayOff[] {
  return globalDaysOff;
}

export function clearPendingDetailPanelOpen(): void {
  pendingOpenItem = null;
}

export function openDetailPanel(target: Task | DetailPanelItem): void {
  const item: DetailPanelItem = 'kind' in target && 'data' in target ? target : { kind: 'issue', data: target };
  clearPendingMilestonePanelOpen();
  cancelPendingMilestoneToDetailTimer();
  if (globalOpenPanel) {
    globalOpenPanel(item);
  } else if (hostCount > 0) {
    pendingOpenItem = item;
  } else if (hostFailed) {
    globalHostErrorHandler?.();
  }
}

export function closeDetailPanel(): void {
  pendingOpenItem = null;
  globalClosePanel?.();
}

export function setRemoveRelationHandler(
  handler: ((sourceId: string, targetId: string) => Promise<void>) | null,
): void {
  globalRemoveRelation = handler;
}

export function getRemoveRelationHandler(): ((sourceId: string, targetId: string) => Promise<void>) | null {
  return globalRemoveRelation;
}
