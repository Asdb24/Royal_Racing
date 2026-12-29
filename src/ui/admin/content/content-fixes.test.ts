import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminActionState } from '@/app/[locale]/admin/_actions/types';
import { loadMessages } from '@/i18n/messages';
import type { AdminHorseRow, AdminJockeyRow, AdminVenueEventRow, AdminVenueRow } from '@/modules/admin';
import { HorsesList, JockeysList, VenueEventsList, VenuesList } from './content-lists';
import { VenueForm } from './venue-form';

const mockedActionState = vi.hoisted(() => ({ current: null as AdminActionState | null }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useActionState: (action: unknown, initial: unknown) => [mockedActionState.current ?? initial, action, false],
  };
});

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));

vi.mock('@/app/[locale]/admin/_actions/content-venue-actions', () => ({
  createVenueAction: vi.fn(),
  updateVenueAction: vi.fn(),
}));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const VENUE: AdminVenueRow = {
  id: 1,
  slug: 'tokyo',
  nameEn: 'Tokyo Racecourse',
  nameJa: '東京競馬場',
  country: 'JP',
  region: 'Tokyo',
  timezone: 'Asia/Tokyo',
  lat: 35.66,
  lng: 139.48,
  surface: ['turf'],
  direction: 'left',
  disciplines: ['gallop'],
  organiser: 'JRA',
  status: 'active',
  circumferenceM: 2083,
  sourceUrl: 'https://japanracing.jp/tokyo',
  version: 1,
  editedByAdminAt: null,
};

const EVENT: AdminVenueEventRow = {
  id: 10,
  venueId: 1,
  venueSlug: 'tokyo',
  year: 1933,
  onDate: null,
  kind: 'founding',
  titleEn: 'Grand Opening',
  titleJa: '東京競馬場開場',
  titleVi: 'Khai trương trường đua',
  summaryEn: 'Summary EN',
  summaryJa: '要約JA',
  summaryVi: 'Tom tat VI',
  bodyEn: 'Body EN',
  bodyJa: '本文JA',
  bodyVi: 'Noi dung VI',
  featured: false,
  horseSlugs: [],
  sourceUrl: 'https://japanracing.jp/ev',
  version: 1,
  editedByAdminAt: null,
};

const HORSE: AdminHorseRow = {
  id: 2,
  slug: 'deep-impact',
  name: 'Deep Impact',
  nameJa: 'ディープインパクト',
  country: 'JP',
  foaledYear: 2002,
  sex: 'horse',
  starts: 14,
  wins: 12,
  recordAsOf: '2006-12-24',
  active: false,
  legend: true,
  silkPattern: 'diamond',
  silkColorA: '#1122aa',
  silkColorB: '#ffffff',
  sourceUrl: 'https://japanracing.jp/h',
  version: 1,
  editedByAdminAt: null,
};

const JOCKEY: AdminJockeyRow = {
  id: 3,
  slug: 'yutaka-take',
  name: 'Yutaka Take',
  nameJa: '武豊',
  country: 'JP',
  noteEn: 'Note',
  noteJa: 'メモ',
  noteVi: 'Ghi chu',
  sourceUrl: 'https://japanracing.jp/j',
  version: 1,
  editedByAdminAt: null,
};

afterEach(() => {
  mockedActionState.current = null;
});

describe('admin content lists localization and ProperName rendering', () => {
  it('renders Japanese primary names, localized event titles, localized country, and route prefixes in ja', async () => {
    const messages = await loadMessages('ja');
    const wrap = (node: ReactNode) =>
      renderToStaticMarkup(createElement(Provider, { locale: 'ja', messages, timeZone: 'Asia/Tokyo' }, node));

    const venuesHtml = wrap(createElement(VenuesList, { items: [VENUE] }));
    expect(venuesHtml).toContain('東京競馬場');
    expect(venuesHtml).not.toContain('Tokyo Racecourse');
    expect(venuesHtml).toContain('/venues/tokyo');
    expect(venuesHtml).toContain('日本');

    const eventsHtml = wrap(createElement(VenueEventsList, { venueSlug: 'tokyo', items: [EVENT] }));
    expect(eventsHtml).toContain('1933 · 東京競馬場開場');
    expect(eventsHtml).not.toContain('Grand Opening');

    const horsesHtml = wrap(createElement(HorsesList, { items: [HORSE] }));
    expect(horsesHtml).toContain('ディープインパクト');
    expect(horsesHtml).not.toContain('Deep Impact');
    expect(horsesHtml).toContain('/horses/deep-impact');

    const jockeysHtml = wrap(createElement(JockeysList, { items: [JOCKEY] }));
    expect(jockeysHtml).toContain('武豊');
    expect(jockeysHtml).not.toContain('Yutaka Take');
    expect(jockeysHtml).toContain('/jockeys/yutaka-take');
  });

  it('renders English primary with Japanese secondary and Vietnamese event titles in vi', async () => {
    const messages = await loadMessages('vi');
    const wrap = (node: ReactNode) =>
      renderToStaticMarkup(createElement(Provider, { locale: 'vi', messages, timeZone: 'Asia/Tokyo' }, node));

    const venuesHtml = wrap(createElement(VenuesList, { items: [VENUE] }));
    expect(venuesHtml.indexOf('Tokyo Racecourse')).toBeLessThan(venuesHtml.indexOf('東京競馬場'));
    expect(venuesHtml).toContain('Nhật Bản');
    expect(venuesHtml).toContain('/venues/tokyo');

    const eventsHtml = wrap(createElement(VenueEventsList, { venueSlug: 'tokyo', items: [EVENT] }));
    expect(eventsHtml).toContain('1933 · Khai trương trường đua');
  });
});

describe('VenueForm MultiCheckGroup errors and localized organiser options', () => {
  it('renders error border, warning icon, aria-hidden asterisk, and localized organiser labels', async () => {
    mockedActionState.current = {
      attemptId: 1,
      status: 'error',
      errors: [{ fieldId: 'venue-surface', message: 'Surface is required' }],
      fieldErrors: { 'venue-surface': 'Surface is required' },
    };
    const messages = await loadMessages('ja');
    const html = renderToStaticMarkup(
      createElement(
        Provider,
        { locale: 'ja', messages, timeZone: 'Asia/Tokyo' },
        createElement(VenueForm, { initial: VENUE, timezones: ['Asia/Tokyo'] }),
      ),
    );
    expect(html).toContain('border-2 border-finish');
    expect(html).toContain('id="venue-surface-error"');
    expect(html).toContain('viewBox="0 0 16 16"');
    expect(html).toContain('<span aria-hidden="true" class="ml-1 text-finish">*</span>');
    expect(html).toContain('JRA（中央競馬）');
    expect(html).toContain('NAR（地方競馬）');
    expect(html).toContain('米国各主催者');
  });
});
