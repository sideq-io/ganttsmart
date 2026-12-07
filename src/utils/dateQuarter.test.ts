import { describe, expect, it } from 'vitest';
import { buildTimeCells, formatDateCompact, startOfQuarter } from './date';

describe('date quarter & compact formatting helpers', () => {
  it('computes startOfQuarter at Jan 1, Apr 1, Jul 1, Oct 1', () => {
    expect(startOfQuarter(new Date(2026, 1, 18))).toEqual(new Date(2026, 0, 1));
    expect(startOfQuarter(new Date(2026, 4, 30))).toEqual(new Date(2026, 3, 1));
    expect(startOfQuarter(new Date(2026, 8, 1))).toEqual(new Date(2026, 6, 1));
    expect(startOfQuarter(new Date(2026, 11, 25))).toEqual(new Date(2026, 9, 1));
  });

  it('builds quarter cells whose day counts sum to totalDays', () => {
    const chartStart = new Date(2026, 1, 15); // Feb 15, 2026
    const cells = buildTimeCells(chartStart, 365, 'quarter');
    expect(cells[0]?.start).toEqual(chartStart);
    expect(cells[1]?.start).toEqual(new Date(2026, 3, 1)); // Apr 1
    expect(cells[2]?.start).toEqual(new Date(2026, 6, 1)); // Jul 1
    expect(cells.reduce((acc, c) => acc + c.days, 0)).toBe(365);
  });

  it('formats compact dates with or without year', () => {
    expect(formatDateCompact('2027-03-01', false)).toBe('Mar 1');
    expect(formatDateCompact('2027-03-01', true)).toBe('Mar 1, 2027');
  });
});
