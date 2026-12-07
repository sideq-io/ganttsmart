import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectNode } from '@/types';
import { Avatar } from '@/utils/avatar';
import FilterBar from './FilterBar';
import Header from './Header';

const projectNodes: ProjectNode[] = [
  {
    id: 'proj-1',
    name: 'Alpha Platform',
    description: '',
    url: '',
    startDate: null,
    startDateResolution: null,
    targetDate: null,
    targetDateResolution: null,
    status: 'In Progress',
    statusId: 's-1',
    statusType: 'started',
    priorityVal: 2,
    priority: 'High',
    leadName: '',
    leadId: null,
    initiativeIds: [],
    milestones: [],
  },
  {
    id: 'proj-2',
    name: 'Beta Mobile',
    description: '',
    url: '',
    startDate: null,
    startDateResolution: null,
    targetDate: null,
    targetDateResolution: null,
    status: 'In Progress',
    statusId: 's-1',
    statusType: 'started',
    priorityVal: 2,
    priority: 'High',
    leadName: '',
    leadId: null,
    initiativeIds: [],
    milestones: [],
  },
];

const headerProps = {
  projectName: 'Beta Mobile',
  loading: false,
  lastSynced: '',
  onRefresh: vi.fn(),
  onDisconnectLinear: vi.fn(),
  onSignOut: vi.fn(),
  theme: 'dark' as const,
  onThemeChange: vi.fn(),
  activeScope: { kind: 'project' as const, id: 'proj-2' },
  initiatives: [],
  projectNodes,
  onSelectScope: vi.fn(),
};

describe('Header breadcrumb and branding', () => {
  it('renders the FolderBreadcrumb trigger and never renders a "Roadmap" segment', () => {
    const html = renderToStaticMarkup(createElement(Header, headerProps));

    expect(html).toContain('data-testid="folder-breadcrumb-trigger"');
    expect(html).toContain('Beta Mobile');
    expect(html).not.toContain('Roadmap');
  });

  it('renders the brand name as "GanttSmart" alongside the Logo mark', () => {
    const html = renderToStaticMarkup(createElement(Header, headerProps));
    expect(html).toContain('GanttSmart');
    expect(html).not.toContain('Ganttsmart');
    expect(html).toContain('data-testid="ganttsmart-logo"');
  });
});

describe('FilterBar', () => {
  it('has no project selector', () => {
    const html = renderToStaticMarkup(
      createElement(FilterBar, {
        filters: { search: '', assignee: '', status: '', dateFrom: '', dateTo: '', showCompleted: true },
        onFiltersChange: vi.fn(),
      }),
    );

    expect(html).not.toContain('aria-haspopup="listbox"');
  });
});

describe('Header account button', () => {
  it('renders Avatar with matching initials and color when userName is provided', () => {
    const userName = 'Alice Smith';
    const html = renderToStaticMarkup(createElement(Header, { ...headerProps, userName }));
    const expectedAvatar = renderToStaticMarkup(
      createElement(Avatar, { name: userName, size: 'sm', className: 'pointer-events-none' }),
    );

    expect(html).toContain('title="Account"');
    expect(html).toContain('aria-label="Account"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain(expectedAvatar);
    expect(html).toContain('>AS<');
  });

  it('falls back cleanly to ? avatar when userName is omitted', () => {
    const html = renderToStaticMarkup(createElement(Header, headerProps));
    const fallbackAvatar = renderToStaticMarkup(
      createElement(Avatar, { name: '', size: 'sm', className: 'pointer-events-none' }),
    );

    expect(html).toContain('title="Account"');
    expect(html).toContain('aria-label="Account"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain(fallbackAvatar);
    expect(html).toContain('>?<');
  });

  it('falls back cleanly to ? avatar when userName is empty or whitespace', () => {
    const emptyHtml = renderToStaticMarkup(createElement(Header, { ...headerProps, userName: '' }));
    const whitespaceHtml = renderToStaticMarkup(createElement(Header, { ...headerProps, userName: '   ' }));
    const fallbackAvatar = renderToStaticMarkup(
      createElement(Avatar, { name: '', size: 'sm', className: 'pointer-events-none' }),
    );

    expect(emptyHtml).toContain(fallbackAvatar);
    expect(emptyHtml).toContain('>?<');
    expect(whitespaceHtml).toContain(fallbackAvatar);
    expect(whitespaceHtml).toContain('>?<');
  });

  it('does not render the legacy SVG person icon', () => {
    const html = renderToStaticMarkup(createElement(Header, { ...headerProps, userName: 'Bob Builder' }));

    expect(html).not.toContain('M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2');
  });
});
