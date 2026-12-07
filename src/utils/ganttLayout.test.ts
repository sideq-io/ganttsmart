import { describe, expect, it } from 'vitest';
import { computeTaskIndent, INDENT_PER_DEPTH } from './ganttLayout';

describe('ganttLayout - computeTaskIndent', () => {
  it('returns 0 for zero or negative depth', () => {
    expect(computeTaskIndent(0)).toBe(0);
    expect(computeTaskIndent(-1)).toBe(0);
  });

  it('scales linearly by INDENT_PER_DEPTH (18px)', () => {
    expect(INDENT_PER_DEPTH).toBe(18);
    expect(computeTaskIndent(1)).toBe(18);
    expect(computeTaskIndent(2)).toBe(36);
    expect(computeTaskIndent(3)).toBe(54);
    expect(computeTaskIndent(5)).toBe(90);
    expect(computeTaskIndent(7)).toBe(126);
    expect(computeTaskIndent(10)).toBe(180);
  });
});
