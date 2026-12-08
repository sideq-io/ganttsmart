import type { GanttRowItem } from '@/types';
import type { GanttRowProps } from './GanttRow';

function sameStringArray(a?: readonly string[], b?: readonly string[]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sameMilestones(a?: GanttRowItem['milestones'], b?: GanttRowItem['milestones']): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i];
    const bi = b[i];
    if (
      !ai ||
      !bi ||
      ai.id !== bi.id ||
      ai.name !== bi.name ||
      ai.targetDate !== bi.targetDate ||
      ai.effectiveTargetDate !== bi.effectiveTargetDate
    ) {
      return false;
    }
  }
  return true;
}

function sameRowContent(a?: GanttRowItem, b?: GanttRowItem): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.rowKey === b.rowKey &&
    a.kind === b.kind &&
    a.id === b.id &&
    a.uuid === b.uuid &&
    a.title === b.title &&
    a.description === b.description &&
    a.startDate === b.startDate &&
    a.due === b.due &&
    a.isStartImplicit === b.isStartImplicit &&
    a.isDueImplicit === b.isDueImplicit &&
    a.isDuePlaceholder === b.isDuePlaceholder &&
    a.isUnscheduled === b.isUnscheduled &&
    a.status === b.status &&
    a.statusType === b.statusType &&
    a.statusId === b.statusId &&
    a.health === b.health &&
    a.priorityVal === b.priorityVal &&
    a.priority === b.priority &&
    a.assignee === b.assignee &&
    a.assigneeId === b.assigneeId &&
    a.url === b.url &&
    a.depth === b.depth &&
    a.childCount === b.childCount &&
    a.isExpandable === b.isExpandable &&
    a.isExpanded === b.isExpanded &&
    a.isAutoExpanded === b.isAutoExpanded &&
    a.isLoadingChildren === b.isLoadingChildren &&
    a.progress === b.progress &&
    a.totalChildren === b.totalChildren &&
    a.completedChildren === b.completedChildren &&
    a.isExternal === b.isExternal &&
    a.isUnscheduledExternal === b.isUnscheduledExternal &&
    a.teamId === b.teamId &&
    a.projectId === b.projectId &&
    a.projectName === b.projectName &&
    a.completedAt === b.completedAt &&
    sameMilestones(a.milestones, b.milestones) &&
    sameStringArray(a.blocks, b.blocks) &&
    sameStringArray(a.blockedBy, b.blockedBy)
  );
}

export function areGanttRowPropsEqual(prev: GanttRowProps, next: GanttRowProps): boolean {
  if (
    !sameRowContent(prev.row, next.row) ||
    prev.chartStart.getTime() !== next.chartStart.getTime() ||
    prev.totalDays !== next.totalDays ||
    prev.today.getTime() !== next.today.getTime() ||
    prev.dayWidth !== next.dayWidth ||
    prev.timeScale !== next.timeScale ||
    prev.visibleColumns !== next.visibleColumns ||
    prev.colWidths !== next.colWidths ||
    prev.stickyOffsets !== next.stickyOffsets ||
    prev.lastFrozenColumn !== next.lastFrozenColumn ||
    prev.onReschedule !== next.onReschedule ||
    prev.onRescheduleStart !== next.onRescheduleStart ||
    prev.onRescheduleRange !== next.onRescheduleRange ||
    prev.onRescheduleRow !== next.onRescheduleRow ||
    prev.onRescheduleStartRow !== next.onRescheduleStartRow ||
    prev.onRescheduleRangeRow !== next.onRescheduleRangeRow ||
    prev.inlineEdit !== next.inlineEdit ||
    prev.rowInlineEdit !== next.rowInlineEdit ||
    prev.onOpenDetail !== next.onOpenDetail ||
    prev.showInlineMilestones !== next.showInlineMilestones ||
    prev.onMilestoneMouseDown !== next.onMilestoneMouseDown ||
    prev.onMilestoneClick !== next.onMilestoneClick ||
    prev.onMilestoneKeyReschedule !== next.onMilestoneKeyReschedule ||
    prev.activeMilestoneDrag?.id !== next.activeMilestoneDrag?.id ||
    prev.activeMilestoneDrag?.delta !== next.activeMilestoneDrag?.delta ||
    prev.multiYear !== next.multiYear ||
    prev.onConnectStart !== next.onConnectStart ||
    prev.onCreateRelationsByIdentifiers !== next.onCreateRelationsByIdentifiers ||
    prev.onRemoveRelation !== next.onRemoveRelation ||
    prev.isConnecting !== next.isConnecting ||
    !sameStringArray(prev.depViolation, next.depViolation) ||
    prev.onReorder !== next.onReorder ||
    prev.isExternalReadOnly !== next.isExternalReadOnly ||
    prev.isHighlighted !== next.isHighlighted ||
    prev.connectHighlight !== next.connectHighlight ||
    prev.depth !== next.depth ||
    prev.childCount !== next.childCount ||
    prev.showTreeGutter !== next.showTreeGutter ||
    prev.collapsed !== next.collapsed ||
    prev.toggleLocked !== next.toggleLocked ||
    prev.onToggleCollapse !== next.onToggleCollapse ||
    prev.daysOff !== next.daysOff ||
    prev.onBarDrag !== next.onBarDrag
  ) {
    return false;
  }

  const kind = next.row.kind;
  const blocksLen = next.row.blocks.length + next.row.blockedBy.length;
  const showsDepColumns = next.visibleColumns.includes('blockedBy') || next.visibleColumns.includes('blocks');
  if (kind === 'issue' && (blocksLen > 0 || showsDepColumns)) {
    if (prev.allKnownTasks !== next.allKnownTasks || prev.getAllKnownTasks !== next.getAllKnownTasks) {
      return false;
    }
    if (blocksLen > 0 && prev.taskByIdMap !== next.taskByIdMap) {
      return false;
    }
    if (prev.getTaskByIdMap !== next.getTaskByIdMap) {
      return false;
    }
  }
  if (next.showInlineMilestones && kind === 'project') {
    if (prev.projectTasks !== next.projectTasks || prev.allKnownTasks !== next.allKnownTasks) {
      return false;
    }
  }
  return true;
}
