const MONTH_DAY_FORMATTER = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const MONTH_DAY_YEAR_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const MONTH_YEAR_FORMATTER = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });
const MONTH_SHORT_FORMATTER = new Intl.DateTimeFormat('en-US', { month: 'short' });

export function formatDate(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return MONTH_DAY_FORMATTER.format(d);
}

export function formatDateShort(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return MONTH_DAY_YEAR_FORMATTER.format(d);
}

export function formatMonthYearLabel(date: Date): string {
  return MONTH_YEAR_FORMATTER.format(date);
}

export function formatMonthShortLabel(date: Date): string {
  return MONTH_SHORT_FORMATTER.format(date);
}

export function formatDateCompact(dateStr: string, includeYear: boolean): string {
  return includeYear ? formatDateShort(dateStr) : formatDate(dateStr);
}

export function formatIsoDate(date: Date): string {
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

export function daysBetween(a: Date, b: Date): number {
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86400000);
}

export function isWeekend(date: Date): boolean {
  const d = date.getDay();
  return d === 0 || d === 6;
}

/** A custom non-work day or range (inclusive, `YYYY-MM-DD`). Without `assigneeName` it applies to everyone. */
export interface NonWorkDayRange {
  startDate: string;
  endDate: string;
  assigneeName?: string | null;
}

/**
 * Which custom non-work days apply to a calculation: every company-wide entry plus the per-person
 * entries whose `assigneeName` equals `assignee`. Omit the calendar (or pass no entries) for plain
 * Monday–Friday math.
 */
export interface WorkCalendar {
  entries: readonly NonWorkDayRange[];
  assignee?: string | null;
}

/**
 * Upper bound on how far the workday helpers walk looking for a workday. An absurd run of
 * consecutive non-work days (e.g. a range covering decades) then falls back to Monday–Friday
 * instead of looping for ages.
 */
export const MAX_NON_WORK_SCAN_DAYS = 3660;
export const MAX_DURATION_WORKDAYS = 3650;

/** Whether a custom entry (not the weekend) takes `isoDate` off for a person. */
export function entryAppliesTo(entry: NonWorkDayRange, isoDate: string, assignee?: string | null): boolean {
  if (isoDate < entry.startDate || isoDate > entry.endDate) return false;
  if (!entry.assigneeName) return true;
  return entry.assigneeName.trim().toLowerCase() === (assignee ?? '').trim().toLowerCase();
}

/** Whether `date` is a weekend or falls in a company-wide / matching per-assignee non-work entry. */
export function isNonWorkDay(date: Date, calendar?: WorkCalendar): boolean {
  if (isWeekend(date)) return true;
  if (!calendar || calendar.entries.length === 0) return false;
  const iso = formatIsoDate(date);
  return calendar.entries.some((e) => entryAppliesTo(e, iso, calendar.assignee));
}

/**
 * Walks `d` (mutated) by `direction` until it is a workday. If the custom calendar blocks more
 * than MAX_NON_WORK_SCAN_DAYS in a row, it settles for the next Monday–Friday instead.
 */
function seekWorkday(d: Date, direction: 1 | -1, calendar?: WorkCalendar): void {
  const origin = new Date(d);
  for (let i = 0; i <= MAX_NON_WORK_SCAN_DAYS; i++) {
    if (!isNonWorkDay(d, calendar)) return;
    d.setDate(d.getDate() + direction);
  }
  d.setTime(origin.getTime());
  while (isWeekend(d)) d.setDate(d.getDate() + direction);
}

/**
 * Snap a non-work date (weekend or a day off that applies to the assignee) to the next (direction = 1) or
 * previous (direction = -1) workday.
 */
export function snapToWorkday(date: Date, direction: 1 | -1, calendar?: WorkCalendar): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  seekWorkday(d, direction, calendar);
  return d;
}

function parseIsoLocal(iso: string): Date {
  const [y = 0, m = 1, day = 1] = iso.split('-').map(Number);
  return new Date(y, m - 1, day);
}

function countWeekdaysInclusive(s: Date, e: Date): number {
  const totalDays = daysBetween(s, e) + 1;
  if (totalDays <= 0) return 0;
  const fullWeeks = Math.floor(totalDays / 7);
  let weekdays = fullWeeks * 5;
  const rem = totalDays % 7;
  const startDay = s.getDay();
  for (let i = 0; i < rem; i++) {
    const dow = (startDay + i) % 7;
    if (dow !== 0 && dow !== 6) weekdays++;
  }
  return weekdays;
}

/** Count workdays between `start` and `end` inclusive. Returns 0 if `end < start`. */
export function countWorkdaysInclusive(start: Date, end: Date, calendar?: WorkCalendar): number {
  const s = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const e = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  if (e < s) return 0;

  if (!calendar || calendar.entries.length === 0) {
    return countWeekdaysInclusive(s, e);
  }

  const startIso = formatIsoDate(s);
  const endIso = formatIsoDate(e);
  const targetAssignee = (calendar.assignee ?? '').trim().toLowerCase();

  const intervals: Array<{ start: string; end: string }> = [];
  for (const entry of calendar.entries) {
    if (entry.assigneeName && entry.assigneeName.trim().toLowerCase() !== targetAssignee) {
      continue;
    }
    const clampedStart = entry.startDate > startIso ? entry.startDate : startIso;
    const clampedEnd = entry.endDate < endIso ? entry.endDate : endIso;
    if (clampedStart <= clampedEnd) {
      intervals.push({ start: clampedStart, end: clampedEnd });
    }
  }

  if (intervals.length === 0) {
    return countWeekdaysInclusive(s, e);
  }

  intervals.sort((a, b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : a.end < b.end ? -1 : a.end > b.end ? 1 : 0,
  );

  const firstInterval = intervals[0];
  if (!firstInterval) {
    return countWeekdaysInclusive(s, e);
  }

  const merged: Array<{ start: string; end: string }> = [firstInterval];
  for (let i = 1; i < intervals.length; i++) {
    const next = intervals[i];
    const cur = merged[merged.length - 1];
    if (!next || !cur) continue;
    if (next.start <= cur.end) {
      if (next.end > cur.end) cur.end = next.end;
    } else {
      merged.push(next);
    }
  }

  let result = countWeekdaysInclusive(s, e);
  for (const iv of merged) {
    result -= countWeekdaysInclusive(parseIsoLocal(iv.start), parseIsoLocal(iv.end));
  }
  return Math.max(0, result);
}

/**
 * Given a start date and a workday count (`>= 1`, inclusive of the first workday),
 * return the resulting end date skipping weekends and any non-work days in `calendar`.
 */
export function addWorkdaysInclusive(start: Date, workdays: number, calendar?: WorkCalendar): Date {
  const cursor = snapToWorkday(start, 1, calendar);
  let remaining = Math.max(0, workdays - 1);
  let blockedRun = 0;
  while (remaining > 0) {
    cursor.setDate(cursor.getDate() + 1);
    if (isNonWorkDay(cursor, calendar)) {
      // An absurd run of blocked days: redo the count with Monday–Friday only
      if (++blockedRun > MAX_NON_WORK_SCAN_DAYS) return addWorkdaysInclusive(start, workdays);
    } else {
      blockedRun = 0;
      remaining--;
    }
  }
  return cursor;
}

/**
 * Shift a task's `[start, due]` schedule by `calendarDeltaDays` while preserving
 * the task's workday duration and skipping weekends (and the days off in `calendar`).
 *
 * Example: Mon→Fri (5 workdays) moved +2 days starts on Wed and finishes on Tue
 * (Wed, Thu, Fri, Mon, Tue = 5 workdays) instead of landing on Sunday.
 */
export function moveTaskDatesPreservingWorkdays(
  start: Date,
  due: Date,
  calendarDeltaDays: number,
  calendar?: WorkCalendar,
): { start: Date; due: Date; workdays: number } {
  const baseStart = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const baseDue = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  const workdays = countWorkdaysInclusive(baseStart, baseDue, calendar);

  if (calendarDeltaDays === 0) {
    return { start: baseStart, due: baseDue, workdays };
  }

  // Inverted dates or tasks made only of non-work days keep calendar-day offset
  if (baseDue < baseStart || workdays === 0) {
    return {
      start: addDays(baseStart, calendarDeltaDays),
      due: addDays(baseDue, calendarDeltaDays),
      workdays,
    };
  }

  const rawStart = addDays(baseStart, calendarDeltaDays);
  const newStart = snapToWorkday(rawStart, calendarDeltaDays > 0 ? 1 : -1, calendar);
  const newDue = addWorkdaysInclusive(newStart, workdays, calendar);
  return { start: newStart, due: newDue, workdays };
}

/**
 * Compute horizontal Gantt bar pixel range (`barLeft`, `barWidth`) from a task's dates.
 * Overdue tasks render verbatim ending on `dueDate` rather than extending to `today`.
 */
export function computeBarDayRange({
  chartStart,
  today,
  dueDate,
  startDate,
  isDone,
  dayWidth,
}: {
  chartStart: Date;
  today: Date;
  dueDate: Date;
  startDate: Date | null;
  isDone: boolean;
  dayWidth: number;
}): { barLeft: number; barWidth: number } {
  const overdue = daysBetween(today, dueDate) < 0;

  let barLeft: number;
  let barWidth: number;
  if (startDate) {
    const startDay = daysBetween(chartStart, startDate);
    const endDay = daysBetween(chartStart, dueDate);
    barLeft = startDay * dayWidth;
    barWidth = Math.max((endDay - startDay + 1) * dayWidth, dayWidth);
  } else if (isDone || overdue) {
    // Completed or overdue without an explicit start date: anchor a compact bar ending on dueDate
    const endDay = daysBetween(chartStart, dueDate);
    barLeft = (endDay - 1) * dayWidth;
    barWidth = Math.max(2 * dayWidth, dayWidth);
  } else {
    const barStartDay = daysBetween(chartStart, today);
    const barEndDay = daysBetween(chartStart, dueDate);
    barLeft = barStartDay * dayWidth;
    barWidth = Math.max((barEndDay - barStartDay + 1) * dayWidth, dayWidth);
  }

  if (barLeft < 0) {
    barWidth = Math.max(barWidth + barLeft, dayWidth);
    barLeft = 0;
  }

  return { barLeft, barWidth };
}

/** Monday of the week containing the given date (local midnight preserved). */
export function startOfWeek(date: Date): Date {
  const d = new Date(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/** First day of the quarter containing the given date (local midnight preserved). */
export function startOfQuarter(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), 1);
  d.setMonth(Math.floor(d.getMonth() / 3) * 3);
  return d;
}

export interface TimeCell {
  start: Date;
  days: number;
}

/**
 * Split the chart range into timeline cells for the given scale.
 * Day: one cell per day. Week: cells break on Mondays. Month: cells break on the 1st.
 * Quarter: cells break on Jan 1, Apr 1, Jul 1, Oct 1.
 * The first and last cells are clamped to the chart range, so widths always sum to totalDays.
 */
export function buildTimeCells(
  chartStart: Date,
  totalDays: number,
  scale: 'day' | 'week' | 'month' | 'quarter',
): TimeCell[] {
  const cells: TimeCell[] = [];
  if (scale === 'day') {
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(chartStart);
      d.setDate(d.getDate() + i);
      cells.push({ start: d, days: 1 });
    }
    return cells;
  }

  let cursor = new Date(chartStart);
  let remaining = totalDays;
  while (remaining > 0) {
    let next: Date;
    if (scale === 'week') {
      next = startOfWeek(cursor);
      next.setDate(next.getDate() + 7);
    } else if (scale === 'quarter') {
      next = startOfQuarter(cursor);
      next.setMonth(next.getMonth() + 3);
    } else {
      next = new Date(cursor);
      next.setDate(1);
      next.setMonth(next.getMonth() + 1);
    }
    const days = Math.min(daysBetween(cursor, next), remaining);
    cells.push({ start: cursor, days });
    cursor = next;
    remaining -= days;
  }
  return cells;
}
