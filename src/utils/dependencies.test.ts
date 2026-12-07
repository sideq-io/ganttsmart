import { describe, expect, it } from 'vitest';
import type { Task } from '@/types';
import { computeCycleForbiddenIds, parseIssueIdTokens, wouldCreateDependencyCycle } from './dependencies';

function makeTask(id: string, { blocks = [], blockedBy = [] }: { blocks?: string[]; blockedBy?: string[] } = {}): Task {
  return {
    id,
    uuid: `uuid-${id}`,
    title: `Task ${id}`,
    description: '',
    due: '2026-05-10',
    startDate: null,
    priorityVal: 2,
    priority: 'High',
    status: 'Todo',
    statusType: 'unstarted',
    assignee: 'Alice',
    url: `https://linear.app/issue/${id}`,
    teamId: 'team-1',
    blocks,
    blockedBy,
    progress: 0,
    totalChildren: 0,
    completedChildren: 0,
  };
}

describe('computeCycleForbiddenIds & wouldCreateDependencyCycle', () => {
  it('detects self-dependency as a cycle in both directions', () => {
    const tasks = [makeTask('A')];

    expect(computeCycleForbiddenIds(tasks, 'A', 'blockedBy')).toEqual(new Set(['A']));
    expect(computeCycleForbiddenIds(tasks, 'A', 'blocks')).toEqual(new Set(['A']));
    expect(wouldCreateDependencyCycle(tasks, 'A', 'A')).toBe(true);
  });

  it('detects direct 2-node cycles in both directions', () => {
    // A blocks B (A -> B)
    const tasks = [makeTask('A', { blocks: ['B'] }), makeTask('B', { blockedBy: ['A'] })];

    // If A is to be blockedBy candidate X (X -> A): B would create B -> A -> B
    expect(computeCycleForbiddenIds(tasks, 'A', 'blockedBy')).toEqual(new Set(['A', 'B']));
    // If B is to block candidate X (B -> X): A would create B -> A -> B
    expect(computeCycleForbiddenIds(tasks, 'B', 'blocks')).toEqual(new Set(['B', 'A']));

    // Adding A -> B again does not create a cycle, whereas B -> A does
    expect(wouldCreateDependencyCycle(tasks, 'A', 'B')).toBe(false);
    expect(wouldCreateDependencyCycle(tasks, 'B', 'A')).toBe(true);
  });

  it('detects transitive 3+ node cycles across linear chains', () => {
    // A -> B -> C -> D
    const tasks = [
      makeTask('A', { blocks: ['B'] }),
      makeTask('B', { blocks: ['C'], blockedBy: ['A'] }),
      makeTask('C', { blocks: ['D'], blockedBy: ['B'] }),
      makeTask('D', { blockedBy: ['C'] }),
    ];

    // Adding X -> B: forbidden X are B, C, D (downstream from B)
    expect(computeCycleForbiddenIds(tasks, 'B', 'blockedBy')).toEqual(new Set(['B', 'C', 'D']));
    // Adding C -> X: forbidden X are C, B, A (upstream from C)
    expect(computeCycleForbiddenIds(tasks, 'C', 'blocks')).toEqual(new Set(['C', 'B', 'A']));

    expect(wouldCreateDependencyCycle(tasks, 'D', 'A')).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, 'D', 'B')).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, 'C', 'A')).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, 'A', 'D')).toBe(false);
  });

  it('symmetrizes partial/asymmetric edges (including external tasks)', () => {
    // Only `blocks` populated on A and only `blockedBy` populated on C, plus external EXT-1/EXT-2
    const tasks = [
      makeTask('A', { blocks: ['B'], blockedBy: ['EXT-1'] }),
      makeTask('B', { blocks: ['EXT-2'] }),
      makeTask('C', { blockedBy: ['B'] }),
    ];

    // Downstream from A: A -> B -> C and B -> EXT-2
    expect(computeCycleForbiddenIds(tasks, 'A', 'blockedBy')).toEqual(new Set(['A', 'B', 'C', 'EXT-2']));
    // Upstream from C: EXT-1 -> A -> B -> C
    expect(computeCycleForbiddenIds(tasks, 'C', 'blocks')).toEqual(new Set(['C', 'B', 'A', 'EXT-1']));

    expect(wouldCreateDependencyCycle(tasks, 'C', 'A')).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, 'C', 'EXT-1')).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, 'EXT-2', 'A')).toBe(true);
  });

  it('terminates on existing cycles in malformed graphs', () => {
    // Existing cycle A -> B -> C -> A, plus D -> A and C -> E
    const tasks = [
      makeTask('A', { blocks: ['B'], blockedBy: ['C', 'D'] }),
      makeTask('B', { blocks: ['C'], blockedBy: ['A'] }),
      makeTask('C', { blocks: ['A', 'E'], blockedBy: ['B'] }),
      makeTask('D', { blocks: ['A'] }),
      makeTask('E', { blockedBy: ['C'] }),
    ];

    expect(computeCycleForbiddenIds(tasks, 'A', 'blockedBy')).toEqual(new Set(['A', 'B', 'C', 'E']));
    expect(computeCycleForbiddenIds(tasks, 'A', 'blocks')).toEqual(new Set(['A', 'B', 'C', 'D']));
    expect(wouldCreateDependencyCycle(tasks, 'E', 'D')).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, 'D', 'E')).toBe(false);
  });

  it('allows valid diamond DAG edges without falsely flagging a cycle', () => {
    // Diamond: A -> B, A -> C, B -> D; test adding C -> D
    const tasks = [
      makeTask('A', { blocks: ['B', 'C'] }),
      makeTask('B', { blocks: ['D'], blockedBy: ['A'] }),
      makeTask('C', { blockedBy: ['A'] }),
      makeTask('D', { blockedBy: ['B'] }),
    ];

    // C blocking D (C -> D) is a valid diamond DAG edge
    expect(computeCycleForbiddenIds(tasks, 'C', 'blocks')).toEqual(new Set(['C', 'A']));
    expect(computeCycleForbiddenIds(tasks, 'D', 'blockedBy')).toEqual(new Set(['D']));
    expect(wouldCreateDependencyCycle(tasks, 'C', 'D')).toBe(false);

    // Full diamond A -> B -> D and A -> C -> D: D -> A would be a cycle, B -> C is valid
    const fullDiamond = [
      makeTask('A', { blocks: ['B', 'C'] }),
      makeTask('B', { blocks: ['D'], blockedBy: ['A'] }),
      makeTask('C', { blocks: ['D'], blockedBy: ['A'] }),
      makeTask('D', { blockedBy: ['B', 'C'] }),
    ];
    expect(wouldCreateDependencyCycle(fullDiamond, 'D', 'A')).toBe(true);
    expect(wouldCreateDependencyCycle(fullDiamond, 'B', 'C')).toBe(false);
  });

  it('handles disconnected components cleanly', () => {
    // Component 1: A -> B; Component 2: C -> D
    const tasks = [
      makeTask('A', { blocks: ['B'] }),
      makeTask('B', { blockedBy: ['A'] }),
      makeTask('C', { blocks: ['D'] }),
      makeTask('D', { blockedBy: ['C'] }),
    ];

    expect(computeCycleForbiddenIds(tasks, 'A', 'blockedBy')).toEqual(new Set(['A', 'B']));
    expect(computeCycleForbiddenIds(tasks, 'A', 'blocks')).toEqual(new Set(['A']));
    expect(computeCycleForbiddenIds(tasks, 'D', 'blocks')).toEqual(new Set(['D', 'C']));

    expect(wouldCreateDependencyCycle(tasks, 'B', 'C')).toBe(false);
    expect(wouldCreateDependencyCycle(tasks, 'D', 'A')).toBe(false);
  });

  it('handles an unknown taskId gracefully', () => {
    const tasks = [makeTask('A', { blocks: ['B'] }), makeTask('B', { blockedBy: ['A'] })];
    expect(computeCycleForbiddenIds(tasks, 'MISSING', 'blockedBy')).toEqual(new Set(['MISSING']));
    expect(computeCycleForbiddenIds(tasks, 'MISSING', 'blocks')).toEqual(new Set(['MISSING']));
    expect(wouldCreateDependencyCycle(tasks, 'MISSING', 'A')).toBe(false);
  });
});

describe('parseIssueIdTokens', () => {
  it('returns empty result for empty or whitespace/delimiter-only input', () => {
    expect(parseIssueIdTokens('')).toEqual({ tokens: [], truncated: false, isMultiToken: false });
    expect(parseIssueIdTokens('   \t\n  ')).toEqual({ tokens: [], truncated: false, isMultiToken: false });
    expect(parseIssueIdTokens(' , , \n ')).toEqual({ tokens: [], truncated: false, isMultiToken: false });
  });

  it('parses a single partial token as single-token', () => {
    expect(parseIssueIdTokens('eng-1')).toEqual({
      tokens: ['ENG-1'],
      truncated: false,
      isMultiToken: false,
    });
    expect(parseIssueIdTokens('  seed  ')).toEqual({
      tokens: ['SEED'],
      truncated: false,
      isMultiToken: false,
    });
  });

  it('parses a single full token as single-token', () => {
    expect(parseIssueIdTokens('ENG-142')).toEqual({
      tokens: ['ENG-142'],
      truncated: false,
      isMultiToken: false,
    });
  });

  it('splits on commas, spaces, newlines, and mixed delimiters', () => {
    expect(parseIssueIdTokens('eng-1, eng-2')).toEqual({
      tokens: ['ENG-1', 'ENG-2'],
      truncated: false,
      isMultiToken: true,
    });
    expect(parseIssueIdTokens('eng-1 eng-2\neng-3\teng-4')).toEqual({
      tokens: ['ENG-1', 'ENG-2', 'ENG-3', 'ENG-4'],
      truncated: false,
      isMultiToken: true,
    });
    expect(parseIssueIdTokens('  eng-1, , \n eng-2 , eng-3  ')).toEqual({
      tokens: ['ENG-1', 'ENG-2', 'ENG-3'],
      truncated: false,
      isMultiToken: true,
    });
  });

  it('deduplicates case-insensitively preserving first-seen order', () => {
    expect(parseIssueIdTokens('eng-2, ENG-1, Eng-2, eng-3, ENG-1')).toEqual({
      tokens: ['ENG-2', 'ENG-1', 'ENG-3'],
      truncated: false,
      isMultiToken: true,
    });
    // Even if all tokens collapse to 1 unique token, isMultiToken reflects raw parts > 1
    expect(parseIssueIdTokens('eng-1, ENG-1')).toEqual({
      tokens: ['ENG-1'],
      truncated: false,
      isMultiToken: true,
    });
  });

  it('truncates to maxTokens (default 20) and sets truncated flag', () => {
    const ids = Array.from({ length: 25 }, (_, i) => `eng-${String(i + 1)}`);
    const result = parseIssueIdTokens(ids.join(', '));

    expect(result.tokens).toHaveLength(20);
    expect(result.tokens[0]).toBe('ENG-1');
    expect(result.tokens[19]).toBe('ENG-20');
    expect(result.truncated).toBe(true);
    expect(result.isMultiToken).toBe(true);

    // Exactly 20 unique tokens (even with duplicates beyond 20 raw parts) is not truncated
    const exact20WithDupes = [...ids.slice(0, 20), 'ENG-1', 'eng-2'].join(' ');
    const exactResult = parseIssueIdTokens(exact20WithDupes);
    expect(exactResult.tokens).toHaveLength(20);
    expect(exactResult.truncated).toBe(false);
    expect(exactResult.isMultiToken).toBe(true);

    // Custom maxTokens
    expect(parseIssueIdTokens('a, b, c, d', 2)).toEqual({
      tokens: ['A', 'B'],
      truncated: true,
      isMultiToken: true,
    });
  });
});
