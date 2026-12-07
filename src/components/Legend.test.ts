import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Legend from './Legend';

describe('Legend', () => {
  const html = renderToStaticMarkup(createElement(Legend));

  it('explains the five schedule states in precedence order, plus today, milestones, and dependency arrows', () => {
    expect(html).toMatch(
      /Done.*Overdue.*In progress.*Late to start.*Not started.*Today.*Milestone.*Dependency.*Schedule conflict.*Cross-project/s,
    );
  });

  it('no longer describes priority', () => {
    for (const priority of ['Urgent', 'High', 'Medium', 'Low', 'None']) {
      expect(html).not.toContain(`>${priority}<`);
    }
  });

  it('draws each swatch from the same classes the bars use', () => {
    for (const state of ['done', 'overdue', 'in-progress', 'late-start', 'not-started']) {
      expect(html).toContain(`bar-swatch bar-${state}`);
    }
    expect(html).not.toContain('linear-gradient');
  });

  it('renders the Today swatch as a soft purple highlight without a dashed line', () => {
    expect(html).not.toContain('dashed');
    expect(html).toContain('bg-accent/20');
  });

  it('renders section headings for schedule states and dependencies', () => {
    expect(html).toContain('Schedule states');
    expect(html).toContain('Dependencies');
    expect(html).toContain('Milestone');
    expect(html).toContain('Schedule conflict');
    expect(html).toContain('Cross-project');
  });

  it('aligns dependency dasharrays (8 4 and 4 3) with DependencyArrows', () => {
    expect(html).toContain('stroke-dasharray="8 4"');
    expect(html).toContain('stroke-dasharray="4 3"');
  });
});
