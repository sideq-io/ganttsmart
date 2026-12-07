import type { ActiveScope, InitiativeNode, Project, ProjectNode } from '@/types';

export const PROJECT_QUERY_PARAM = 'project';
export const INITIATIVE_QUERY_PARAM = 'initiative';
export const SCOPE_QUERY_PARAM = 'scope';

/** Read and trim the `?project=` query parameter from a search string. */
export function readProjectParam(search: string): string | null {
  const raw = new URLSearchParams(search).get(PROJECT_QUERY_PARAM);
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed || null;
}

/** Build a full deep-link URL `${origin}/app?project=<id>`. */
export function buildProjectDeepLink(origin: string, projectId: string): string {
  const url = new URL('/app', origin);
  url.searchParams.set(PROJECT_QUERY_PARAM, projectId);
  return url.toString();
}

/** Build a full deep-link URL `${origin}/app?initiative=<id>` or `${origin}/app?project=<id>`. */
export function buildEntityDeepLink(origin: string, target: { kind: 'project' | 'initiative'; id: string }): string {
  const url = new URL('/app', origin);
  url.searchParams.set(target.kind === 'initiative' ? INITIATIVE_QUERY_PARAM : PROJECT_QUERY_PARAM, target.id);
  return url.toString();
}

/** Read `?initiative=` query parameter from a search string. */
export function readInitiativeParam(search: string): string | null {
  const raw = new URLSearchParams(search).get(INITIATIVE_QUERY_PARAM);
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed || null;
}

/** Read `?scope=workspace` or `?scope=none` query parameter from a search string. */
export function readScopeParam(search: string): 'workspace' | 'none' | null {
  const raw = new URLSearchParams(search).get(SCOPE_QUERY_PARAM)?.trim().toLowerCase();
  if (raw === 'workspace') return 'workspace';
  if (raw === 'none') return 'none';
  return null;
}

/** Parse any deep-link scope (`?initiative=`, `?project=`, `?scope=workspace`, or `?scope=none`) from search params. */
export function readRequestedScope(
  search: string,
): { kind: 'workspace' | 'none' | 'initiative' | 'project'; value: string } | null {
  const init = readInitiativeParam(search);
  if (init) return { kind: 'initiative', value: init };
  const proj = readProjectParam(search);
  if (proj) return { kind: 'project', value: proj };
  const scope = readScopeParam(search);
  if (scope === 'workspace') return { kind: 'workspace', value: '' };
  if (scope === 'none') return { kind: 'none', value: '' };
  return null;
}

/**
 * Resolve which scope (initiative, project, none, or workspace) to load from URL params, saved scope, or workspace fallback.
 */
export function resolveActiveScope(
  initiatives: InitiativeNode[],
  projects: Array<Project | ProjectNode>,
  search: string,
  savedScope: ActiveScope | null | undefined,
  savedProjectId?: string | null,
): ActiveScope {
  const req = readRequestedScope(search);
  if (req) {
    if (req.kind === 'workspace') {
      return { kind: 'workspace', id: '' };
    }
    if (req.kind === 'none') {
      return { kind: 'none', id: '' };
    }
    if (req.kind === 'initiative') {
      const lower = req.value.toLowerCase();
      const matched =
        initiatives.find((i) => i.id === req.value) ??
        initiatives.find((i) => i.id.toLowerCase() === lower) ??
        initiatives.find((i) => i.slugId && i.slugId.toLowerCase() === lower) ??
        initiatives.find((i) => i.name.trim().toLowerCase() === lower);
      if (matched) return { kind: 'initiative', id: matched.id };
    }
    if (req.kind === 'project') {
      const lower = req.value.toLowerCase();
      const matched =
        projects.find((p) => p.id === req.value) ??
        projects.find((p) => p.id.toLowerCase() === lower) ??
        projects.find((p) => p.name.trim().toLowerCase() === lower);
      if (matched) return { kind: 'project', id: matched.id };
    }
  }

  if (savedScope) {
    if (savedScope.kind === 'workspace') return { kind: 'workspace', id: '' };
    if (savedScope.kind === 'none') return { kind: 'none', id: '' };
    if (savedScope.kind === 'initiative' && initiatives.some((i) => i.id === savedScope.id)) {
      return { kind: 'initiative', id: savedScope.id };
    }
    if (savedScope.kind === 'project' && projects.some((p) => p.id === savedScope.id)) {
      return { kind: 'project', id: savedScope.id };
    }
  }

  const trimmedSavedProj = savedProjectId?.trim();
  if (trimmedSavedProj && projects.some((p) => p.id === trimmedSavedProj)) {
    return { kind: 'project', id: trimmedSavedProj };
  }

  const firstProject = projects[0];
  if (firstProject) return { kind: 'project', id: firstProject.id };
  const firstInitiative = initiatives[0];
  if (firstInitiative) return { kind: 'initiative', id: firstInitiative.id };
  return { kind: 'workspace', id: '' };
}

/** Return updated URLSearchParams synchronized to `scope`, or `null` if already synchronized. */
export function syncScopeQueryParam(scope: ActiveScope, searchParams: URLSearchParams): URLSearchParams | null {
  if (scope.kind === 'project') {
    if (!scope.id) return null;
    if (
      searchParams.get(PROJECT_QUERY_PARAM) === scope.id &&
      !searchParams.has(INITIATIVE_QUERY_PARAM) &&
      !searchParams.has(SCOPE_QUERY_PARAM)
    ) {
      return null;
    }
    const next = new URLSearchParams(searchParams);
    next.delete(INITIATIVE_QUERY_PARAM);
    next.delete(SCOPE_QUERY_PARAM);
    next.set(PROJECT_QUERY_PARAM, scope.id);
    return next;
  }
  if (scope.kind === 'initiative') {
    if (!scope.id) return null;
    if (
      searchParams.get(INITIATIVE_QUERY_PARAM) === scope.id &&
      !searchParams.has(PROJECT_QUERY_PARAM) &&
      !searchParams.has(SCOPE_QUERY_PARAM)
    ) {
      return null;
    }
    const next = new URLSearchParams(searchParams);
    next.delete(PROJECT_QUERY_PARAM);
    next.delete(SCOPE_QUERY_PARAM);
    next.set(INITIATIVE_QUERY_PARAM, scope.id);
    return next;
  }
  const targetScope = scope.kind === 'none' ? 'none' : 'workspace';
  if (
    searchParams.get(SCOPE_QUERY_PARAM) === targetScope &&
    !searchParams.has(PROJECT_QUERY_PARAM) &&
    !searchParams.has(INITIATIVE_QUERY_PARAM)
  ) {
    return null;
  }
  const next = new URLSearchParams(searchParams);
  next.delete(PROJECT_QUERY_PARAM);
  next.delete(INITIATIVE_QUERY_PARAM);
  next.set(SCOPE_QUERY_PARAM, targetScope);
  return next;
}

/** Build the GCP `/api/linear/authorize` URL, preserving `?project=`, `?initiative=`, or `?scope=` via server cookies. */
export function buildGcpLinearAuthorizeUrl(search: string): string {
  const req = readRequestedScope(search);
  if (!req) return '/api/linear/authorize';
  const params = new URLSearchParams();
  if (req.kind === 'workspace' || req.kind === 'none') params.set(SCOPE_QUERY_PARAM, req.kind);
  else params.set(req.kind === 'initiative' ? INITIATIVE_QUERY_PARAM : PROJECT_QUERY_PARAM, req.value);
  return `/api/linear/authorize?${params.toString()}`;
}
