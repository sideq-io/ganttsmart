import type { ActiveScope, InitiativeNode, Project, ProjectNode } from '@/types';

export const PROJECT_QUERY_PARAM = 'project';
export const INITIATIVE_QUERY_PARAM = 'initiative';
export const SCOPE_QUERY_PARAM = 'scope';
export const OAUTH_PROJECT_STORAGE_KEY = 'linear_oauth_project';
export const OAUTH_SCOPE_STORAGE_KEY = 'linear_oauth_scope';

interface StorageRead {
  getItem(key: string): string | null;
}

interface StorageWrite {
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type StorageLike = StorageRead & StorageWrite;

function defaultSessionStorage(): StorageLike | undefined {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : undefined;
  } catch {
    return undefined;
  }
}

/** Read and trim the `?project=` query parameter from a search string. */
export function readProjectParam(search: string): string | null {
  const raw = new URLSearchParams(search).get(PROJECT_QUERY_PARAM);
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed || null;
}

/**
 * Resolve which project ID to load:
 * 1. Explicit `?project=` query parameter (matching exact ID, case-insensitive ID, or case-insensitive name).
 * 2. Saved project ID from localStorage (if still present in projects).
 * 3. First available project.
 */
export function resolveProjectId(
  projects: Project[],
  requestedProject: string | null | undefined,
  savedProjectId: string | null | undefined,
): string {
  if (projects.length === 0) return '';

  const trimmedRequest = requestedProject?.trim();
  if (trimmedRequest) {
    const lower = trimmedRequest.toLowerCase();
    const matched =
      projects.find((p) => p.id === trimmedRequest) ??
      projects.find((p) => p.id.toLowerCase() === lower) ??
      projects.find((p) => p.name.trim().toLowerCase() === lower);
    if (matched) return matched.id;
  }

  const trimmedSaved = savedProjectId?.trim();
  if (trimmedSaved && projects.some((p) => p.id === trimmedSaved)) {
    return trimmedSaved;
  }

  return projects[0].id;
}

/** Build `/app` or `/app?project=<id>`. */
export function buildAppPathWithProject(projectId?: string | null, basePath = '/app'): string {
  const trimmed = projectId?.trim();
  if (!trimmed) return basePath;
  const params = new URLSearchParams({ [PROJECT_QUERY_PARAM]: trimmed });
  return `${basePath}?${params.toString()}`;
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

/** Read `?scope=workspace` query parameter from a search string. */
export function readScopeParam(search: string): 'workspace' | null {
  const raw = new URLSearchParams(search).get(SCOPE_QUERY_PARAM)?.trim().toLowerCase();
  return raw === 'workspace' ? 'workspace' : null;
}

/** Parse any deep-link scope (`?initiative=`, `?project=`, or `?scope=workspace`) from search params. */
export function readRequestedScope(
  search: string,
): { kind: 'workspace' | 'initiative' | 'project'; value: string } | null {
  const init = readInitiativeParam(search);
  if (init) return { kind: 'initiative', value: init };
  const proj = readProjectParam(search);
  if (proj) return { kind: 'project', value: proj };
  if (readScopeParam(search) === 'workspace') return { kind: 'workspace', value: '' };
  return null;
}

/**
 * Resolve which scope (initiative, project, or workspace) to load from URL params, saved scope, or workspace fallback.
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

  if (projects.length > 0) return { kind: 'project', id: projects[0].id };
  if (initiatives.length > 0) return { kind: 'initiative', id: initiatives[0].id };
  return { kind: 'workspace', id: '' };
}

/** Build `/app` path preserving scope query params. */
export function buildAppPathWithScope(scope?: ActiveScope | null, basePath = '/app'): string {
  if (!scope) return basePath;
  const params = new URLSearchParams();
  if (scope.kind === 'workspace') {
    params.set(SCOPE_QUERY_PARAM, 'workspace');
  } else if (scope.id.trim()) {
    params.set(scope.kind === 'initiative' ? INITIATIVE_QUERY_PARAM : PROJECT_QUERY_PARAM, scope.id.trim());
  } else {
    return basePath;
  }
  return `${basePath}?${params.toString()}`;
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
  if (
    searchParams.get(SCOPE_QUERY_PARAM) === 'workspace' &&
    !searchParams.has(PROJECT_QUERY_PARAM) &&
    !searchParams.has(INITIATIVE_QUERY_PARAM)
  ) {
    return null;
  }
  const next = new URLSearchParams(searchParams);
  next.delete(PROJECT_QUERY_PARAM);
  next.delete(INITIATIVE_QUERY_PARAM);
  next.set(SCOPE_QUERY_PARAM, 'workspace');
  return next;
}

/**
 * Return updated URLSearchParams with `project=<projectId>`, or `null` if already synchronized.
 */
export function syncProjectQueryParam(projectId: string, searchParams: URLSearchParams): URLSearchParams | null {
  if (!projectId) return null;
  if (searchParams.get(PROJECT_QUERY_PARAM) === projectId) return null;
  const next = new URLSearchParams(searchParams);
  next.set(PROJECT_QUERY_PARAM, projectId);
  return next;
}

export function savePendingOAuthProject(
  projectId: string | null | undefined,
  storage: StorageWrite | undefined = defaultSessionStorage(),
): void {
  if (!storage) return;
  try {
    const trimmed = projectId?.trim();
    if (trimmed) {
      storage.setItem(OAUTH_PROJECT_STORAGE_KEY, trimmed);
      storage.setItem(OAUTH_SCOPE_STORAGE_KEY, JSON.stringify({ kind: 'project', id: trimmed } satisfies ActiveScope));
    } else {
      storage.removeItem(OAUTH_PROJECT_STORAGE_KEY);
      storage.removeItem(OAUTH_SCOPE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors (private mode, disabled storage, etc.)
  }
}

export function peekPendingOAuthProject(storage: StorageRead | undefined = defaultSessionStorage()): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(OAUTH_PROJECT_STORAGE_KEY);
    const trimmed = raw?.trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

export function clearPendingOAuthProject(
  storage: Pick<StorageWrite, 'removeItem'> | undefined = defaultSessionStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(OAUTH_PROJECT_STORAGE_KEY);
    storage.removeItem(OAUTH_SCOPE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function consumePendingOAuthProject(storage: StorageLike | undefined = defaultSessionStorage()): string | null {
  const value = peekPendingOAuthProject(storage);
  if (value !== null) clearPendingOAuthProject(storage);
  return value;
}

/** Resolve the `/app` redirect path after OAuth callback, preserving any pending `?project=`, `?initiative=`, or `?scope=`. */
export function resolvePostOAuthRedirectPath(
  search: string,
  storage: StorageLike | undefined = defaultSessionStorage(),
): string {
  const req = readRequestedScope(search);
  if (req) {
    if (storage) {
      try {
        storage.removeItem(OAUTH_PROJECT_STORAGE_KEY);
        storage.removeItem(OAUTH_SCOPE_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    return buildAppPathWithScope({ kind: req.kind, id: req.value });
  }
  if (storage) {
    try {
      const rawScope = storage.getItem(OAUTH_SCOPE_STORAGE_KEY);
      if (rawScope) {
        storage.removeItem(OAUTH_SCOPE_STORAGE_KEY);
        storage.removeItem(OAUTH_PROJECT_STORAGE_KEY);
        const parsed = JSON.parse(rawScope) as Partial<ActiveScope>;
        if (parsed.kind === 'workspace' || parsed.kind === 'initiative' || parsed.kind === 'project') {
          return buildAppPathWithScope({ kind: parsed.kind, id: typeof parsed.id === 'string' ? parsed.id : '' });
        }
      }
    } catch {
      // Fall back to legacy project key
    }
  }
  const project = consumePendingOAuthProject(storage);
  return buildAppPathWithProject(project);
}

export function savePendingOAuthScope(
  search: string,
  storage: StorageWrite | undefined = defaultSessionStorage(),
): ActiveScope | null {
  const req = readRequestedScope(search);
  if (!req) return null;
  const scope: ActiveScope = { kind: req.kind, id: req.value };
  if (storage) {
    try {
      storage.setItem(OAUTH_SCOPE_STORAGE_KEY, JSON.stringify(scope));
      if (req.kind === 'project') storage.setItem(OAUTH_PROJECT_STORAGE_KEY, req.value);
      else storage.removeItem(OAUTH_PROJECT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return scope;
}

/** Build the GCP `/api/linear/authorize` URL and persist any `?project=`, `?initiative=`, or `?scope=` across the OAuth round-trip. */
export function buildGcpLinearAuthorizeUrl(
  search: string,
  storage: StorageLike | undefined = defaultSessionStorage(),
): string {
  const saved = savePendingOAuthScope(search, storage);
  if (saved) {
    const params = new URLSearchParams();
    if (saved.kind === 'workspace') params.set(SCOPE_QUERY_PARAM, 'workspace');
    else params.set(saved.kind === 'initiative' ? INITIATIVE_QUERY_PARAM : PROJECT_QUERY_PARAM, saved.id);
    return `/api/linear/authorize?${params.toString()}`;
  }
  if (storage) {
    try {
      const rawScope = storage.getItem(OAUTH_SCOPE_STORAGE_KEY);
      if (rawScope) {
        const parsed = JSON.parse(rawScope) as Partial<ActiveScope>;
        if (parsed.kind === 'workspace') return `/api/linear/authorize?${SCOPE_QUERY_PARAM}=workspace`;
        if (parsed.kind === 'initiative' && parsed.id) {
          return `/api/linear/authorize?${new URLSearchParams({ [INITIATIVE_QUERY_PARAM]: parsed.id }).toString()}`;
        }
      }
    } catch {
      // Fall through to legacy project key
    }
  }
  const project = peekPendingOAuthProject(storage);
  if (!project) return '/api/linear/authorize';
  const params = new URLSearchParams({ [PROJECT_QUERY_PARAM]: project });
  return `/api/linear/authorize?${params.toString()}`;
}
