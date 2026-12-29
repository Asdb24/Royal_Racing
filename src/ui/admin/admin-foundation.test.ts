import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buttonClasses } from '@/ui/button';
import { AdminStaleBox } from './admin-stale-box';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function readRel(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

describe('shared button and reduced-motion rules', () => {
  it('includes rr-btn marker class in buttonClasses for both variants', () => {
    expect(buttonClasses('primary')).toContain('rr-btn');
    expect(buttonClasses('quiet')).toContain('rr-btn');
  });

  it('disables button press scale and transition duration under both reduced-motion paths', () => {
    const css = readRel('src/app/styles/reduced-motion.css');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?button,\s*\.rr-btn\s*\{[\s\S]*?scale:\s*none\s*!important;[\s\S]*?transition-duration:\s*0\.01ms\s*!important;/);
    expect(css).toMatch(/html\[data-motion='off'\]\s+button,\s*html\[data-motion='off'\]\s+\.rr-btn\s*\{[\s\S]*?scale:\s*none\s*!important;[\s\S]*?transition-duration:\s*0\.01ms\s*!important;/);
  });
});

describe('AdminStaleBox', () => {
  it('renders a labelled region with latest values and a reload link', () => {
    const html = renderToStaticMarkup(
      createElement(AdminStaleBox, {
        heading: 'Someone else saved changes first',
        body: 'Reload to review latest values.',
        latestValues: [
          { label: 'Hold duration', value: '15' },
          { label: 'Max tickets', value: '6' },
        ],
        reloadHref: '/en/admin/settings',
        reloadLabel: 'Reload latest data',
      }),
    );

    expect(html).toContain('role="region"');
    expect(html).toContain('aria-labelledby="');
    expect(html).toContain('Someone else saved changes first');
    expect(html).toContain('Reload to review latest values.');
    expect(html).toContain('<dl');
    expect(html).toContain('Hold duration');
    expect(html).toContain('15');
    expect(html).toContain('href="/en/admin/settings"');
    expect(html).toContain('Reload latest data');
    expect(html).toContain('rr-btn');
  });
});
