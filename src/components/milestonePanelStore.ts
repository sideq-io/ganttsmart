import type { Milestone, Task } from '@/types';
import { clearPendingDetailPanelOpen } from './detailPanelStore';

let globalOpenPanel: ((milestone: Milestone, issues: Task[]) => void) | null = null;
let globalClosePanel: (() => void) | null = null;
let hostCount = 0;
let pendingOpen: { milestone: Milestone; issues: Task[] } | null = null;
let globalUpdateDate: ((milestoneId: string, targetDate: string) => Promise<void>) | null = null;

export function mountMilestonePanelHost(): () => void {
  hostCount += 1;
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

export function registerMilestonePanelHandlers(
  open: ((milestone: Milestone, issues: Task[]) => void) | null,
  close: (() => void) | null,
): void {
  globalOpenPanel = open;
  globalClosePanel = close;
  if (open && pendingOpen) {
    const queued = pendingOpen;
    pendingOpen = null;
    open(queued.milestone, queued.issues);
  }
}

export function clearPendingMilestonePanelOpen(): void {
  pendingOpen = null;
}

export function openMilestonePanel(milestone: Milestone, issues: Task[] = []): void {
  clearPendingDetailPanelOpen();
  if (globalOpenPanel) {
    globalOpenPanel(milestone, issues);
  } else if (hostCount > 0) {
    pendingOpen = { milestone, issues };
  }
}

export function closeMilestonePanel(): void {
  pendingOpen = null;
  globalClosePanel?.();
}

/** Register the handler used by the panel's date picker. Pass null for read-only views. */
export function setMilestoneDateHandler(
  handler: ((milestoneId: string, targetDate: string) => Promise<void>) | null,
): void {
  globalUpdateDate = handler;
}

export function getMilestoneDateHandler(): ((milestoneId: string, targetDate: string) => Promise<void>) | null {
  return globalUpdateDate;
}
