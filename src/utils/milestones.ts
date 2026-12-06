/**
 * Utilities for classifying, positioning, and laying out milestones on the timeline.
 */

import type { Milestone, Task } from '@/types';
import { formatIsoDate } from './date';
import { MILESTONE_ROW_HEIGHT } from './ganttLayout';
import { isIgnoredTask } from './issues';

export { MILESTONE_ROW_HEIGHT };

export interface ClassifiedMilestone extends Milestone {
  effectiveTargetDate: string;
  isTargetImplicit: boolean;
  derivedIssueCount: number;
}

export interface ClassifyMilestonesResult {
  scheduled: ClassifiedMilestone[];
  unscheduled: Milestone[];
}

/**
 * Splits milestones into scheduled (explicit `targetDate`, or undated with >=1 active assigned
 * issue using `max(due)` / project fallback) and unscheduled (undated with 0 active assigned issues).
 */
export function classifyMilestones({
  milestones,
  tasks,
  unscheduledTasks = [],
  projectTargetDate,
  today,
}: {
  milestones: Milestone[];
  tasks: Task[];
  unscheduledTasks?: Task[];
  projectTargetDate?: string | null;
  today?: Date;
}): ClassifyMilestonesResult {
  const scheduledDueByMilestone = new Map<string, string[]>();
  const assignedUuidsByMilestone = new Map<string, Set<string>>();

  for (const t of tasks) {
    if (isIgnoredTask(t) || !t.milestoneId) continue;
    let set = assignedUuidsByMilestone.get(t.milestoneId);
    if (!set) {
      set = new Set();
      assignedUuidsByMilestone.set(t.milestoneId, set);
    }
    set.add(t.uuid);
    if (t.due) {
      let dues = scheduledDueByMilestone.get(t.milestoneId);
      if (!dues) {
        dues = [];
        scheduledDueByMilestone.set(t.milestoneId, dues);
      }
      dues.push(t.due);
    }
  }

  for (const t of unscheduledTasks) {
    if (isIgnoredTask(t) || !t.milestoneId) continue;
    let set = assignedUuidsByMilestone.get(t.milestoneId);
    if (!set) {
      set = new Set();
      assignedUuidsByMilestone.set(t.milestoneId, set);
    }
    set.add(t.uuid);
  }

  const todayIso = formatIsoDate(today ?? new Date());
  const scheduled: ClassifiedMilestone[] = [];
  const unscheduled: Milestone[] = [];

  for (const m of milestones) {
    const assignedCount = assignedUuidsByMilestone.get(m.id)?.size ?? 0;
    if (m.targetDate) {
      scheduled.push({
        ...m,
        effectiveTargetDate: m.targetDate,
        isTargetImplicit: false,
        derivedIssueCount: assignedCount,
      });
    } else if (assignedCount > 0) {
      const dues = scheduledDueByMilestone.get(m.id);
      const maxDue = dues && dues.length > 0 ? dues.reduce((best, d) => (d > best ? d : best)) : undefined;
      const effectiveTargetDate = maxDue || projectTargetDate || todayIso;
      scheduled.push({
        ...m,
        effectiveTargetDate,
        isTargetImplicit: true,
        derivedIssueCount: assignedCount,
      });
    } else {
      unscheduled.push({
        ...m,
        isTargetImplicit: false,
        derivedIssueCount: 0,
      });
    }
  }

  scheduled.sort((a, b) => {
    const cmp = a.effectiveTargetDate.localeCompare(b.effectiveTargetDate);
    if (cmp !== 0) return cmp;
    return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name);
  });

  return { scheduled, unscheduled };
}

/** Estimated width reserved for a milestone label when calculating overlap */
export function estimateMilestoneWidth(name: string): number {
  return Math.max(70, Math.min(160, name.length * 7 + 24));
}

/**
 * Decides whether the milestone name should flip to the left of the diamond
 * so it is not clipped off the right edge of the timeline.
 * Also guards against flipping left when the left side has less space than the right.
 */
export function isMilestoneLabelFlipped(x: number, timelineWidth: number, labelWidth = 140): boolean {
  return x + labelWidth > timelineWidth && x > timelineWidth - x;
}

/**
 * Assigns each milestone to lane 0 or 1 within the pinned milestone row.
 * Default is lane 0; milestones that would collide with the previous milestone
 * in lane 0 are assigned to lane 1. If both lanes overlap, they strictly alternate
 * based on the previous assignment so mixed-length labels alternate 0, 1, 0, 1.
 */
export function assignMilestoneLanes(
  milestones: Array<{ id: string; name: string; dayOffset: number }>,
  dayWidth: number,
  timelineWidth: number,
): Map<string, 0 | 1> {
  const lanes = new Map<string, 0 | 1>();
  if (milestones.length === 0) return lanes;

  const sorted = [...milestones].sort((a, b) => a.dayOffset - b.dayOffset || a.id.localeCompare(b.id));

  const laneEnds: [number, number] = [-Infinity, -Infinity];
  let lastLane: 0 | 1 = 1;

  for (const m of sorted) {
    const x = m.dayOffset * dayWidth + dayWidth / 2;
    const width = estimateMilestoneWidth(m.name);
    const flipped = isMilestoneLabelFlipped(x, timelineWidth, width);

    const footprintStart = flipped ? x - width - 8 : x - 8;
    const footprintEnd = flipped ? x + 8 : x + width + 8;

    let assignedLane: 0 | 1;
    if (footprintStart >= laneEnds[0]) {
      assignedLane = 0;
    } else if (footprintStart >= laneEnds[1]) {
      assignedLane = 1;
    } else {
      // Both lanes overlap: strictly alternate from the previous milestone's lane
      assignedLane = lastLane === 0 ? 1 : 0;
    }

    lanes.set(m.id, assignedLane);
    lastLane = assignedLane;
    laneEnds[assignedLane] = Math.max(laneEnds[assignedLane], footprintEnd);
  }

  return lanes;
}
