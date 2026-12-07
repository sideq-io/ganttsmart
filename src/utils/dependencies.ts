import type { Task } from '@/types';

/**
 * Computes the set of task IDs that would create a dependency cycle if connected to `taskId`
 * in the given direction:
 * - `direction === 'blockedBy'`: candidates X where adding `X -> taskId` (`X` blocks `taskId`)
 *   creates a cycle (i.e., `taskId` itself or anything reachable downstream from `taskId`).
 * - `direction === 'blocks'`: candidates X where adding `taskId -> X` (`taskId` blocks `X`)
 *   creates a cycle (i.e., `taskId` itself or anything reachable upstream from `taskId`).
 */
export function computeCycleForbiddenIds(
  tasks: readonly Task[],
  taskId: string,
  direction: 'blockedBy' | 'blocks',
): Set<string> {
  const blocksMap = new Map<string, Set<string>>();
  const blockedByMap = new Map<string, Set<string>>();

  const addEdge = (blockerId: string, blockedId: string) => {
    let blocksSet = blocksMap.get(blockerId);
    if (!blocksSet) {
      blocksSet = new Set<string>();
      blocksMap.set(blockerId, blocksSet);
    }
    blocksSet.add(blockedId);

    let blockedBySet = blockedByMap.get(blockedId);
    if (!blockedBySet) {
      blockedBySet = new Set<string>();
      blockedByMap.set(blockedId, blockedBySet);
    }
    blockedBySet.add(blockerId);
  };

  for (const t of tasks) {
    for (const blockedId of t.blocks) {
      addEdge(t.id, blockedId);
    }
    for (const blockerId of t.blockedBy) {
      addEdge(blockerId, t.id);
    }
  }

  const forbidden = new Set<string>([taskId]);
  const adjacency = direction === 'blockedBy' ? blocksMap : blockedByMap;

  const queue: string[] = [taskId];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    if (current === undefined) continue;
    const neighbors = adjacency.get(current);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (!forbidden.has(next)) {
        forbidden.add(next);
        queue.push(next);
      }
    }
  }

  return forbidden;
}

/**
 * Returns true if adding the relation "`sourceId` blocks `targetId`" (`sourceId -> targetId`)
 * would create a dependency cycle (including self-dependency).
 */
export function wouldCreateDependencyCycle(tasks: readonly Task[], sourceId: string, targetId: string): boolean {
  if (sourceId === targetId) return true;
  return computeCycleForbiddenIds(tasks, sourceId, 'blocks').has(targetId);
}

/**
 * Parses a raw string of one or more issue ID tokens separated by whitespace or commas.
 * Uppercases and deduplicates tokens case-insensitively while preserving first-seen order,
 * and caps the returned tokens at `maxTokens`.
 */
export function parseIssueIdTokens(
  raw: string,
  maxTokens = 20,
): { tokens: string[]; truncated: boolean; isMultiToken: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { tokens: [], truncated: false, isMultiToken: false };
  }

  const parts = trimmed.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) {
    return { tokens: [], truncated: false, isMultiToken: false };
  }

  const isMultiToken = parts.length > 1;
  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const part of parts) {
    const upper = part.toUpperCase();
    if (!seen.has(upper)) {
      seen.add(upper);
      deduped.push(upper);
    }
  }

  if (deduped.length > maxTokens) {
    return {
      tokens: deduped.slice(0, maxTokens),
      truncated: true,
      isMultiToken,
    };
  }

  return {
    tokens: deduped,
    truncated: false,
    isMultiToken,
  };
}
