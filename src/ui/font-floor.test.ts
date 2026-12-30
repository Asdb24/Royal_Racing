import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function collectComponentFiles(dirRel: string): string[] {
  const absDir = path.resolve(process.cwd(), dirRel);
  const results: string[] = [];
  for (const entry of readdirSync(absDir)) {
    const full = path.join(absDir, entry);
    const rel = path.relative(process.cwd(), full).replace(/\\/g, '/');
    if (statSync(full).isDirectory()) {
      results.push(...collectComponentFiles(rel));
    } else if (/\.(?:ts|tsx)$/.test(entry) && !/\.test\.(?:ts|tsx)$/.test(entry)) {
      results.push(rel);
    }
  }
  return results.sort();
}

const EXPANDED_DIRS = [
  'src/ui/waitlist',
  'src/ui/ballot',
  'src/ui/packages',
  'src/ui/alerts',
  'src/ui/admin/packages',
  'src/ui/seats',
] as const;

const SHARED_FILES = [
  'src/ui/proper-name.tsx',
  'src/ui/grade-tag.tsx',
  'src/ui/tentative-tag.tsx',
  'src/ui/source-link.tsx',
  'src/ui/term.tsx',
  'src/ui/pagination.tsx',
  'src/ui/locale-switch.tsx',
  'src/ui/locale-popover.tsx',
  'src/ui/header-nav.tsx',
  'src/ui/motion/course-scroll-scene.tsx',
  'src/ui/motion/count-up.tsx',
  'src/ui/motion/parallax.tsx',
  'src/ui/motion/reveal.tsx',
  'src/ui/motion/scroll-scene.tsx',
  'src/ui/motion/split-heading.tsx',
  'src/ui/tickets/ticket-pass.tsx',
  'src/ui/tickets/ticket-pass-parts.tsx',
  'src/ui/tickets/cancel-ticket-dialog.tsx',
  'src/ui/orders/order-ticket-reveal.tsx',
  'src/ui/orders/order-ticket-transfer-slot.tsx',
  'src/ui/transfer/send-transfer-form.tsx',
  'src/ui/transfer/send-transfer-dialog.tsx',
  'src/ui/transfer/recall-transfer-form.tsx',
  'src/ui/transfer/return-ticket-form.tsx',
  'src/ui/transfer/return-ticket-dialog.tsx',
  'src/ui/transfer/outgoing-transfers.tsx',
  'src/ui/transfer/transfer-invite-actions.tsx',
  'src/ui/transfer/transfer-invite-view.tsx',
  'src/app/[locale]/glossary/page.tsx',
  'src/ui/silk.tsx',
  'src/ui/filter-form.tsx',
  ...EXPANDED_DIRS.flatMap(collectComponentFiles),
] as const;

const UNIQUE_SHARED_FILES = [...new Set(SHARED_FILES)];

const HOME_OVERRIDE_FILES = [
  'src/ui/race/stage-infield.tsx',
  'src/ui/home/featured-days-section.tsx',
  'src/ui/home/history-spotlight.tsx',
  'src/ui/home/how-to-buy-section.tsx',
] as const;

function readRel(rel: string): string {
  return readFileSync(path.resolve(process.cwd(), rel), 'utf8');
}

describe('shared component 16px font floor', () => {
  it.each(UNIQUE_SHARED_FILES)('%s uses no sub-16px Tailwind text classes', (rel) => {
    // Strip ruby furigana (<rt>) annotations, which are intentionally smaller than base kanji.
    const source = readRel(rel).replace(/<rt\b[^>]*>/g, '<rt>');
    expect(source).not.toMatch(/\btext-(?:xs|sm)\b/);
    expect(source).not.toMatch(/text-\[0\.(?:[0-7]\d*|8[0-8]\d*)(?:rem|em)\]/);
    expect(source).not.toMatch(/text-\[(?:\d|1[0-5])(?:\.\d+)?px\]/);
  });

  it.each(['xs', 'sm'])('text-%s never renders below 16px', (size) => {
    expect(readRel('src/app/styles/tokens.css')).toMatch(new RegExp(`--text-${size}: max\\(16px, `));
  });

  it('base.css keeps .rr-term-popover font-size >= 16px', () => {
    const baseCss = readRel('src/app/styles/base.css');
    const block = baseCss.match(/\.rr-term-popover\s*\{[^}]*\}/)?.[0] ?? '';
    expect(block).toMatch(/font-size:\s*max\(16px,/);
  });

  it.each(HOME_OVERRIDE_FILES)('%s contains no local !text-[ font-size overrides', (rel) => {
    const source = readRel(rel);
    expect(source).not.toMatch(/!text-\[/);
    expect(source).not.toMatch(/!h-\[22px\]/);
  });
});
