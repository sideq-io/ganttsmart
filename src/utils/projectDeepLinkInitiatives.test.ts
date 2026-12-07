import { describe, expect, it } from 'vitest';
import type { InitiativeNode, ProjectNode } from '@/types';
import {
  buildEntityDeepLink,
  buildGcpLinearAuthorizeUrl,
  readInitiativeParam,
  readRequestedScope,
  readScopeParam,
  resolveActiveScope,
  syncScopeQueryParam,
} from './projectDeepLink';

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
  it('parses ?initiative=, ?project=, ?scope=workspace, and ?scope=none params', () => {
    expect(readInitiativeParam('?initiative=init-uuid-7')).toBe('init-uuid-7');
    expect(readScopeParam('?scope=workspace')).toBe('workspace');
    expect(readScopeParam('?scope=none')).toBe('none');
    expect(readScopeParam('?scope=other')).toBeNull();
    expect(readRequestedScope('?initiative=I-7')).toEqual({ kind: 'initiative', value: 'I-7' });
    expect(readRequestedScope('?project=proj-uuid-1')).toEqual({ kind: 'project', value: 'proj-uuid-1' });
    expect(readRequestedScope('?scope=workspace')).toEqual({ kind: 'workspace', value: '' });
    expect(readRequestedScope('?scope=none')).toEqual({ kind: 'none', value: '' });
  });

  it('resolves ActiveScope by initiative UUID, slugId, name, project, workspace, none, or saved scope', () => {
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
    expect(resolveActiveScope(initiatives, projects, '?scope=none', null)).toEqual({
      kind: 'none',
      id: '',
    });
    expect(resolveActiveScope(initiatives, projects, '', { kind: 'none', id: '' })).toEqual({
      kind: 'none',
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

  it('builds entity deep links and synchronizes query params cleanly', () => {
    expect(buildEntityDeepLink('https://ganttsmart.app', { kind: 'initiative', id: 'init-1' })).toBe(
      'https://ganttsmart.app/app?initiative=init-1',
    );

    const synced = syncScopeQueryParam(
      { kind: 'initiative', id: 'init-1' },
      new URLSearchParams('project=proj-1&foo=bar'),
    );
    expect(synced).not.toBeNull();
    if (!synced) return;
    expect(synced.get('initiative')).toBe('init-1');
    expect(synced.has('project')).toBe(false);
    expect(synced.get('foo')).toBe('bar');
    expect(syncScopeQueryParam({ kind: 'initiative', id: 'init-1' }, synced)).toBeNull();

    const noneSynced = syncScopeQueryParam({ kind: 'none', id: '' }, new URLSearchParams('initiative=init-1'));
    expect(noneSynced).not.toBeNull();
    if (!noneSynced) return;
    expect(noneSynced.get('scope')).toBe('none');
    expect(noneSynced.has('initiative')).toBe(false);
    expect(syncScopeQueryParam({ kind: 'none', id: '' }, noneSynced)).toBeNull();
  });

  it('preserves initiative, workspace, and none scopes on GCP authorize URLs', () => {
    expect(buildGcpLinearAuthorizeUrl('?initiative=init-uuid-7')).toBe('/api/linear/authorize?initiative=init-uuid-7');
    expect(buildGcpLinearAuthorizeUrl('?scope=workspace')).toBe('/api/linear/authorize?scope=workspace');
    expect(buildGcpLinearAuthorizeUrl('?scope=none')).toBe('/api/linear/authorize?scope=none');
  });
});
