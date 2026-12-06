import { describe, expect, it } from 'vitest';
import type { InitiativeNode, ProjectNode } from '@/types';
import {
  OAUTH_PROJECT_STORAGE_KEY,
  OAUTH_SCOPE_STORAGE_KEY,
  buildAppPathWithScope,
  buildEntityDeepLink,
  buildGcpLinearAuthorizeUrl,
  readInitiativeParam,
  readRequestedScope,
  readScopeParam,
  resolveActiveScope,
  resolvePostOAuthRedirectPath,
  savePendingOAuthScope,
  syncScopeQueryParam,
} from './projectDeepLink';

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
  };
}

const initiatives: InitiativeNode[] = [
  {
    id: 'init-uuid-7',
    slugId: 'I-7',
    name: 'BC15 Gen 1',
    description: '',
    content: '',
    url: '',
    status: 'Active',
    statusType: 'started',
    health: 'onTrack',
    priorityVal: 1,
    priority: 'Urgent',
    ownerName: 'Andrew',
    ownerId: 'u-1',
    startDate: null,
    targetDate: null,
    targetDateResolution: null,
    parentInitiativeId: null,
  },
];

const projects: ProjectNode[] = [
  {
    id: 'proj-uuid-1',
    name: 'Ops MVP',
    description: '',
    url: '',
    startDate: null,
    startDateResolution: null,
    targetDate: null,
    targetDateResolution: null,
    status: 'In Progress',
    statusId: 'ps-1',
    statusType: 'started',
    priorityVal: 2,
    priority: 'High',
    leadName: 'Bob',
    leadId: 'u-2',
    initiativeIds: ['init-uuid-7'],
    milestones: [],
  },
];

describe('projectDeepLink initiative & workspace scope helpers', () => {
  it('parses ?initiative=, ?project=, and ?scope=workspace params', () => {
    expect(readInitiativeParam('?initiative=init-uuid-7')).toBe('init-uuid-7');
    expect(readScopeParam('?scope=workspace')).toBe('workspace');
    expect(readScopeParam('?scope=other')).toBeNull();
    expect(readRequestedScope('?initiative=I-7')).toEqual({ kind: 'initiative', value: 'I-7' });
    expect(readRequestedScope('?project=proj-uuid-1')).toEqual({ kind: 'project', value: 'proj-uuid-1' });
    expect(readRequestedScope('?scope=workspace')).toEqual({ kind: 'workspace', value: '' });
  });

  it('resolves ActiveScope by initiative UUID, slugId, name, project, workspace, or saved scope', () => {
    expect(resolveActiveScope(initiatives, projects, '?initiative=I-7', null)).toEqual({
      kind: 'initiative',
      id: 'init-uuid-7',
    });
    expect(resolveActiveScope(initiatives, projects, '?initiative=bc15%20gen%201', null)).toEqual({
      kind: 'initiative',
      id: 'init-uuid-7',
    });
    expect(resolveActiveScope(initiatives, projects, '?scope=workspace', null)).toEqual({
      kind: 'workspace',
      id: '',
    });
    expect(resolveActiveScope(initiatives, projects, '', { kind: 'initiative', id: 'init-uuid-7' })).toEqual({
      kind: 'initiative',
      id: 'init-uuid-7',
    });
    expect(resolveActiveScope(initiatives, projects, '', null, 'proj-uuid-1')).toEqual({
      kind: 'project',
      id: 'proj-uuid-1',
    });
    // Unrecognized ?project= falls through to savedScope instead of jumping to projects[0]
    expect(
      resolveActiveScope(initiatives, projects, '?project=unknown-id', { kind: 'initiative', id: 'init-uuid-7' }),
    ).toEqual({
      kind: 'initiative',
      id: 'init-uuid-7',
    });
  });

  it('builds paths, entity deep links, and synchronizes query params cleanly', () => {
    expect(buildAppPathWithScope({ kind: 'initiative', id: 'init-1' })).toBe('/app?initiative=init-1');
    expect(buildAppPathWithScope({ kind: 'workspace', id: '' })).toBe('/app?scope=workspace');
    expect(buildEntityDeepLink('https://ganttsmart.app', { kind: 'initiative', id: 'init-1' })).toBe(
      'https://ganttsmart.app/app?initiative=init-1',
    );

    const synced = syncScopeQueryParam(
      { kind: 'initiative', id: 'init-1' },
      new URLSearchParams('project=proj-1&foo=bar'),
    )!;
    expect(synced.get('initiative')).toBe('init-1');
    expect(synced.has('project')).toBe(false);
    expect(synced.get('foo')).toBe('bar');
    expect(syncScopeQueryParam({ kind: 'initiative', id: 'init-1' }, synced)).toBeNull();
  });

  it('preserves initiative and workspace scopes across GCP and post-OAuth redirects', () => {
    const storage = makeMemoryStorage();
    expect(buildGcpLinearAuthorizeUrl('?initiative=init-uuid-7', storage)).toBe(
      '/api/linear/authorize?initiative=init-uuid-7',
    );
    expect(storage.getItem(OAUTH_SCOPE_STORAGE_KEY)).toBe(JSON.stringify({ kind: 'initiative', id: 'init-uuid-7' }));
    expect(storage.getItem(OAUTH_PROJECT_STORAGE_KEY)).toBeNull();

    expect(resolvePostOAuthRedirectPath('', storage)).toBe('/app?initiative=init-uuid-7');
    expect(storage.getItem(OAUTH_SCOPE_STORAGE_KEY)).toBeNull();

    savePendingOAuthScope('?scope=workspace', storage);
    expect(resolvePostOAuthRedirectPath('', storage)).toBe('/app?scope=workspace');
  });
});
