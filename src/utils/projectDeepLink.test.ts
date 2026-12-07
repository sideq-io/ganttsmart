import { describe, expect, it } from 'vitest';
import { buildGcpLinearAuthorizeUrl, buildProjectDeepLink, readProjectParam } from './projectDeepLink';

describe('readProjectParam', () => {
  it('reads and trims the project query parameter', () => {
    expect(readProjectParam('?project=proj-2')).toBe('proj-2');
    expect(readProjectParam('?foo=1&project=%20proj-2%20')).toBe('proj-2');
  });

  it('returns null when project parameter is missing or blank', () => {
    expect(readProjectParam('')).toBeNull();
    expect(readProjectParam('?foo=bar')).toBeNull();
    expect(readProjectParam('?project=')).toBeNull();
    expect(readProjectParam('?project=%20%20')).toBeNull();
  });
});

describe('URL building', () => {
  it('builds full project deep-link URLs', () => {
    expect(buildProjectDeepLink('https://gantt.example.com', 'proj-2')).toBe(
      'https://gantt.example.com/app?project=proj-2',
    );
    expect(buildProjectDeepLink('http://127.0.0.1:4173/', 'proj-2')).toBe('http://127.0.0.1:4173/app?project=proj-2');
  });
});

describe('GCP OAuth authorize URL', () => {
  it('passes ?project= through to /api/linear/authorize when present', () => {
    expect(buildGcpLinearAuthorizeUrl('?project=proj-2')).toBe('/api/linear/authorize?project=proj-2');
    expect(buildGcpLinearAuthorizeUrl('')).toBe('/api/linear/authorize');
  });
});
