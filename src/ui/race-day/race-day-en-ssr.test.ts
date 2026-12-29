import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { importAll } from '@/importer/plan';
import { getRaceDay } from '@/modules/race-days';
import {
  RaceDayHero,
  RaceDaySchedule,
  RaceDayStands,
  RaceDayVenueGuide,
} from './index';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => createElement('a', { href, ...rest }, children),
}));

const DATA_DIR = path.resolve(import.meta.dirname, '../../../data');

function loadLocaleMessages(locale: 'en' | 'ja' | 'vi') {
  return {
    ...JSON.parse(readFileSync(path.resolve(process.cwd(), `messages/${locale}/common.json`), 'utf8')),
    ...JSON.parse(readFileSync(path.resolve(process.cwd(), `messages/${locale}/race-day.json`), 'utf8')),
  };
}

const MESSAGES = {
  en: loadLocaleMessages('en'),
  ja: loadLocaleMessages('ja'),
  vi: loadLocaleMessages('vi'),
};

let db: Db;

beforeAll(async () => {
  db = await createTestDb();
  const report = await importAll(db, DATA_DIR, { write: true });
  expect(report.ok).toBe(true);
});

function renderLocale(locale: 'en' | 'ja' | 'vi', content: ReactNode): string {
  const IntlProvider = NextIntlClientProvider as ComponentType<
    Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'>
  >;
  return renderToStaticMarkup(
    createElement(
      IntlProvider,
      {
        locale,
        messages: MESSAGES[locale],
        timeZone: locale === 'ja' ? 'Asia/Tokyo' : 'America/New_York',
      },
      content,
    ),
  );
}

function renderEn(content: ReactNode): string {
  return renderLocale('en', content);
}

async function renderDay(slug: string, locale: 'en' | 'ja' | 'vi' = 'en', now = new Date('2027-01-15T12:00:00Z')): Promise<string> {
  const day = await getRaceDay(db, slug);
  expect(day, `missing race day ${slug}`).not.toBeNull();
  const content = createElement(
    'div',
    null,
    createElement(RaceDayHero, { day: day!, now, saleContext: { now } }),
    createElement(RaceDayStands, { day: day!, saleContext: { now } }),
    createElement(RaceDaySchedule, { day: day! }),
    createElement(RaceDayVenueGuide, { day: day! }),
  );
  return renderLocale(locale, content);
}

async function renderDayEn(slug: string): Promise<string> {
  return renderDay(slug, 'en');
}

describe('Race Day English SSR integration', () => {
  it('renders Churchill Downs Derby Day with headline first, program table, imperial distance, anchors, and no fake buy buttons', async () => {
    const html = await renderDayEn('churchill-downs-2027-05-01');
    expect(html).toContain('Kentucky Derby');
    expect(html).toContain('2,012 m (1 1/4 miles)');
    expect(html).toContain('id="stand-bend"');
    expect(html).toContain('id="stand-main"');
    expect(html).toContain('id="stand-finish"');
    expect(html).toContain('id="stand-standing"');
    expect(html).not.toContain('Tickets open once accounts are available');
    expect(html).toContain('Eastern Time (EDT)');
    expect(html).not.toContain('America/Kentucky/Louisville');
    expect(html).toContain('<table');
    expect(html).toContain('<thead');
    const derbyIdx = html.indexOf('Kentucky Derby', html.indexOf('id="schedule-heading"'));
    const americanTurfIdx = html.indexOf('American Turf Stakes', html.indexOf('id="schedule-heading"'));
    expect(derbyIdx).toBeGreaterThan(-1);
    expect(americanTurfIdx).toBeGreaterThan(derbyIdx);
    const gradeLabelMatches = html.match(/>Grade:</g) ?? [];
    expect(gradeLabelMatches.length).toBe(0);
    expect(html).not.toMatch(/<button[^>]*>[^<]*(?:Buy|Checkout|Purchase)/i);
    expect(html).not.toMatch(/\b(?:common|raceDay)\.[a-zA-Z0-9_]+\b/);
  });

  it('renders Tokyo Derby Day with dual timezone and estimated time tag', async () => {
    const html = await renderDayEn('tokyo-2027-05-30');
    expect(html).toContain('Tokyo Yushun');
    expect(html).toContain('21:00, May 29');
    expect(html).toContain('Estimated time');
  });

  it('renders non-selling closed venue reason clearly', async () => {
    const day = await getRaceDay(db, 'tokyo-2027-05-30');
    const closedDay = { ...day!, venue: { ...day!.venue, status: 'closed' as const } };
    const html = renderEn(createElement(RaceDayStands, { day: closedDay }));
    expect(html).toContain('this racecourse is closed');
  });

  it('renders Obihiro (Ban\'ei 200m straight), Meadowlands (Harness, no empty grade), and Kasamatsu (no empty badges)', async () => {
    const obihiroHtml = await renderDayEn('obihiro-2027-01-02');
    expect(obihiroHtml).toContain('BG1');
    expect(obihiroHtml).toContain('Ban&#x27;ei');
    expect(obihiroHtml).toContain('200 m straight Ban&#x27;ei course with two hills');
    expect(obihiroHtml).toContain('Track length');
    expect(obihiroHtml).not.toContain('Track circumference');

    const meadowlandsHtml = await renderDayEn('meadowlands-2027-07-03');
    expect(meadowlandsHtml).toContain('Harness');
    expect(meadowlandsHtml).toContain('data-discipline="harness"');
    expect(meadowlandsHtml).toContain('sulkies');
    expect(meadowlandsHtml).not.toContain('Grade ');

    const kasamatsuHtml = await renderDayEn('kasamatsu-2027-05-27');
    expect(kasamatsuHtml).toContain('Oguri Cap Kinen');
    expect(kasamatsuHtml).not.toContain('Grade ');
    expect(kasamatsuHtml).not.toContain('Racing type:');
  });
});

describe('Race Day wave-2 special disciplines and closed pricing', () => {
  it('uses straight-course copy on Obihiro (no bend/turn/vòng/khúc cua/コーナー) across EN/JA/VI and explains BG1', async () => {
    const obEn = await renderDay('obihiro-2027-01-02', 'en');
    expect(obEn).not.toContain('Bend stand');
    expect(obEn).not.toContain('final turn');
    expect(obEn).not.toContain('Turn direction');
    expect(obEn).toMatch(/popoverTarget=/i);

    const obJa = await renderDay('obihiro-2027-01-02', 'ja');
    expect(obJa).not.toContain('コーナースタンド');
    expect(obJa).not.toContain('最終コーナー');
    expect(obJa).not.toContain('回り方向');
    expect(obJa).toMatch(/popoverTarget=/i);

    const obVi = await renderDay('obihiro-2027-01-02', 'vi');
    expect(obVi).not.toContain('Khán đài Khúc cua');
    expect(obVi).not.toContain('khúc cua');
    expect(obVi.toLowerCase()).not.toContain('vòng');
    expect(obVi).toMatch(/popoverTarget=/i);
  });

  it('hides Japanese secondary names on Meadowlands in EN/VI and omits empty Grade column', async () => {
    const mEn = await renderDay('meadowlands-2027-07-03', 'en');
    expect(mEn).not.toContain('メドウランズ競馬場');
    expect(mEn).toContain('Harness');
    expect(mEn).not.toContain('>Grade<');

    const mVi = await renderDay('meadowlands-2027-07-03', 'vi');
    expect(mVi).not.toContain('メドウランズ競馬場');
  });

  it('hides stand prices when a race day is closed or in the past', async () => {
    const day = await getRaceDay(db, 'tokyo-2027-05-30');
    const pastNow = new Date('2028-01-01T00:00:00Z');
    const html = renderEn(createElement(RaceDayStands, { day: day!, saleContext: { now: pastNow } }));
    expect(html).not.toContain('¥');
    expect(html).toContain('already finished');
  });
});
