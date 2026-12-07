import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Legend from './Legend';

describe('Legend', () => {
  const html = renderToStaticMarkup(createElement(Legend));

  it('explains the five schedule states in precedence order, plus today, milestones, estimated date, dependency arrows, and initiative health', () => {
    expect(html).toMatch(
      /Done.*Overdue.*In progress.*Late to start.*Not started.*Today.*Milestone.*Estimated date.*Dependency.*Schedule conflict.*Cross-project.*Initiative health.*On track.*At risk.*Off track/s,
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
    const todayMatch = html.match(/<div[^>]*data-testid="legend-today-swatch"[^>]*>/);
    expect(todayMatch).not.toBeNull();
    expect(todayMatch?.[0]).toContain('bg-accent/20');
    expect(todayMatch?.[0]).not.toContain('dashed');
  });

  it('renders dashed implicit-date bar swatch and semantic CSS tokens instead of hardcoded hex', () => {
    const implicitMatch = html.match(/<div[^>]*data-testid="legend-implicit-bar-swatch"[^>]*>/);
    expect(implicitMatch).not.toBeNull();
    expect(implicitMatch?.[0]).toContain('border-dashed');
    expect(implicitMatch?.[0]).toContain('opacity-75');

    expect(html).toContain('var(--color-high)');
    expect(html).toContain('var(--color-cross-project)');
    expect(html).not.toContain('#f97316');
    expect(html).not.toContain('#8b5cf6');
    expect(html).not.toContain('amber-');
  });

  it('renders section headings for schedule states, dependencies, and initiative health', () => {
    expect(html).toContain('Schedule states');
    expect(html).toContain('Dependencies');
    expect(html).toContain('Milestone');
    expect(html).toContain('Estimated date');
    expect(html).toContain('Schedule conflict');
    expect(html).toContain('Cross-project');
    expect(html).toContain('Initiative health');
    expect(html).toContain('data-testid="legend-health-onTrack"');
    expect(html).toContain('data-testid="legend-health-atRisk"');
    expect(html).toContain('data-testid="legend-health-offTrack"');
  });

  it('aligns dependency dasharrays (8 4 and 4 3) with DependencyArrows', () => {
    expect(html).toContain('stroke-dasharray="8 4"');
    expect(html).toContain('stroke-dasharray="4 3"');
  });
});
