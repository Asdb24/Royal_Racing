import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { loadMessages } from '@/i18n/messages';
import { CourseStandFootprints } from '@/ui/course/course-stand-footprints';
import type { StandSummary } from '@/ui/seats/types';
import { StandDiagram } from './stand-diagram';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const STANDS: StandSummary[] = [
  { code: 'bend', kind: 'reserved', name: 'Turn Stand', description: '180 seats', priceMinor: 3000, currency: 'JPY', covered: false, viewLabel: 'Final turn exit view', freeCount: 50, wheelchairFreeCount: 2 },
  { code: 'main', kind: 'reserved', name: 'Main Grandstand', description: '180 seats', priceMinor: 5000, currency: 'JPY', covered: true, viewLabel: 'Broad view of the course', freeCount: 80, wheelchairFreeCount: 4 },
];

async function renderDiagram(props: Partial<ComponentProps<typeof StandDiagram>>) {
  const messages = await loadMessages('en');
  return renderToStaticMarkup(
    createElement(Provider, { locale: 'en', messages, timeZone: 'America/New_York' },
      createElement(StandDiagram, {
        venueSlug: 'tokyo', surfaces: ['turf', 'dirt'], direction: 'left',
        stands: STANDS, priceTexts: { bend: '¥3,000', main: '¥5,000' },
        visibleStands: ['bend', 'main'], selectedStand: 'main', hoveredStand: null,
        onSelect: vi.fn(), onHover: vi.fn(), ...props,
      }),
    ),
  );
}

describe('Items 14 & 15: stand diagram caption, edge cases, and right-handed checkmark', () => {
  it('renders a fixed-height caption with name, view, price and no aria-live or role=status', async () => {
    const html = await renderDiagram({ hoveredStand: 'bend' });
    const captionHtml = html.match(/<div[^>]*data-testid="stand-diagram-caption"[\s\S]*?<\/p><\/div>/)?.[0] ?? '';
    expect(captionHtml).not.toBe('');
    expect(captionHtml).not.toMatch(/aria-live|role="status"/);
    expect(captionHtml).toContain('Turn Stand');
    expect(captionHtml).toContain('Final turn exit view');
    expect(captionHtml).toContain('¥3,000');
    expect(captionHtml).toContain('Viewing');
  });

  it('keeps selected stand distinct from hovered stand and ignores filtered-out hover', async () => {
    const html = await renderDiagram({ venueSlug: 'nakayama', direction: 'right', visibleStands: ['main'], hoveredStand: 'bend' });
    const captionHtml = html.match(/data-testid="stand-diagram-caption"[\s\S]*?<\/p><\/div>/)?.[0] ?? '';
    expect(captionHtml).toContain('Main Grandstand');
    expect(captionHtml).toContain('Selected');
    expect(html).toContain('data-footprint="main" data-stand-code="main" data-selected="true" data-active="false"');
  });

  it('counter-mirrors selected checkmark on right-handed tracks and disables footprint transition on reduced motion', () => {
    const svgHtml = renderToStaticMarkup(createElement('svg', null, createElement(CourseStandFootprints, { codes: ['bend', 'main'], selectedStand: 'main', mirrored: true })));
    expect(svgHtml).toMatch(/<path[^>]*transform="translate\([^)]+\) scale\(-1 1\)"/);
    const css = readFileSync(path.resolve(process.cwd(), 'src/ui/race-day/race-day-scroll.css'), 'utf8');
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*?\.rr-stand-footprint rect/);
    expect(css).toMatch(/html\[data-motion='off'\]\s+\.rr-stand-stage\s+\.rr-stand-footprint rect/);
  });

  it('falls back to first visible stand when selectedStand is filtered out and clears hidden checkmark', async () => {
    const html = await renderDiagram({ selectedStand: 'bend', visibleStands: ['main'], hoveredStand: null });
    const captionHtml = html.match(/data-testid="stand-diagram-caption"[\s\S]*?<\/p><\/div>/)?.[0] ?? '';
    expect(captionHtml).toContain('data-stand-code="main"');
    expect(captionHtml).toContain('Main Grandstand');
    expect(captionHtml).toContain('Viewing');
    expect(html).toContain('data-highlight-stand="main"');
    expect(html).toContain('data-footprint="bend" data-stand-code="bend" data-selected="false"');
    expect(html).not.toContain('href="#stand-bend"');
  });

  it('highlights nothing and renders an empty reserved caption when visibleStands is empty', async () => {
    const html = await renderDiagram({ selectedStand: 'bend', visibleStands: [], hoveredStand: null });
    const captionHtml = html.match(/<div[^>]*data-testid="stand-diagram-caption"[^>]*>[\s\S]*?<\/div>/)?.[0] ?? '';
    expect(html).not.toContain('data-selected="true"');
    expect(captionHtml).toContain('data-caption-state="empty"');
    expect(captionHtml).not.toContain('Turn Stand');
    expect(html).toContain('viewBox="92 24 1016 530"');
    expect(html).not.toContain('viewBox="92 24 1016 496"');
  });

  it('guards useScrolledStand against empty or filtered-out visibleStands', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/ui/race-day/use-scrolled-stand.ts'), 'utf8');
    expect(src).toMatch(/visibleStands\.length === 0/);
    expect(src).toMatch(/visibleStands\.includes\(scrolled\)/);
  });

  it('guards StandDiagram onStandSelect and onStandHover against filtered-out stands and clears scroll accent on hover', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/ui/race-day/stand-diagram.tsx'), 'utf8');
    expect(src).toMatch(/onStandSelect=\{\(code\) => \{ if \(visibleStands\.includes\(code\)\) props\.onSelect\(code\); \}\}/);
    expect(src).toMatch(/onStandHover=\{\(code\) => \{ if \(!code \|\| visibleStands\.includes\(code\)\) props\.onHover\(code\); \}\}/);
    expect(src).toContain('data-scroll-stand={safeHovered ? undefined : (safeScrolled ?? undefined)}');
    const bookingSrc = readFileSync(path.resolve(process.cwd(), 'src/ui/seats/race-day-booking.tsx'), 'utf8');
    expect(bookingSrc).toContain('data-focus-stand={focusStand}');
  });
});
