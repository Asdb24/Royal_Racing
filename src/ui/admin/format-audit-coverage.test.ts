import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import enAdmin from '../../../messages/en/admin.json';
import jaAdmin from '../../../messages/ja/admin.json';
import viAdmin from '../../../messages/vi/admin.json';
import {
  countryEnum,
  dateStatusEnum,
  directionEnum,
  disciplineEnum,
  eventKindEnum,
  horseSexEnum,
  lotteryStatusEnum,
  orderStatusEnum,
  organiserEnum,
  outboxKindEnum,
  packageStatusEnum,
  raceDayStatusEnum,
  refundStatusEnum,
  resaleListingStatusEnum,
  silkPatternEnum,
  userRoleEnum,
  venueStatusEnum,
  venueSurfaceEnum,
} from '@/db/schema/enums';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import type { AuditLogItem } from '@/modules/admin';
import { AuditList } from './audit-list';
import { formatAuditObject, type AuditFormatContext } from './format-audit';
import { discoverAuditFields } from './testing-audit-fields';

const LOCALES = { en: enAdmin.admin, ja: jaAdmin.admin, vi: viAdmin.admin } as const;
const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

function getNested(root: unknown, dotKey: string): string {
  let cur: unknown = root;
  for (const part of dotKey.split('.')) {
    if (typeof cur !== 'object' || cur === null || !Object.hasOwn(cur, part)) {
      throw new Error(`Missing message key: ${dotKey}`);
    }
    cur = (cur as Record<string, unknown>)[part];
  }
  if (typeof cur !== 'string') throw new Error(`Non-string key: ${dotKey}`);
  return cur;
}

function makeT(root: unknown): (key: string, values?: Record<string, string | number>) => string {
  return (key, values) => {
    const raw = getNested(root, key);
    if (!values) return raw;
    return raw.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? `{${k}}`));
  };
}

function makeRealCtx(locale: Locale, entity?: string): AuditFormatContext {
  const admin = LOCALES[locale];
  return {
    locale,
    entity,
    t: makeT(admin.audit),
    tStatus: makeT(admin.status),
    tRoles: makeT(admin.roles),
    tStands: makeT(admin.stands),
    tOrderStatus: makeT(admin.orderStatus),
    tRefundStatus: makeT(admin.orderDetail.refundStatus),
    tJobKinds: makeT(admin.recovery.jobKinds),
    tContent: makeT(admin.content),
    tResaleStatus: makeT(admin.resale.status),
    tPackageStatus: makeT(admin.packages.status),
  } as AuditFormatContext;
}

function parseLabel(formatted: string): string {
  const idx = formatted.indexOf(': ');
  return idx === -1 ? formatted : formatted.slice(0, idx);
}

describe('formatAuditObject coverage against real recordAudit calls and real admin.json', () => {
  const discovered = discoverAuditFields();

  it('discovers all recordAudit caller files and field pairs from the AST', () => {
    expect(discovered.files.length).toBeGreaterThanOrEqual(12);
    expect(discovered.pairs.length).toBeGreaterThanOrEqual(70);
    for (const entity of ['lottery', 'package', 'resale_listing']) {
      expect(discovered.pairs.some((pair) => pair.entity === entity), entity).toBe(true);
    }
  });

  it('localizes every field name written by recordAudit across en, ja, and vi', () => {
    for (const locale of ['en', 'ja', 'vi'] as const) {
      for (const { entity, field, file } of discovered.pairs) {
        const ctx = makeRealCtx(locale, entity);
        const formatted = formatAuditObject({ [field]: 'SAMPLE_VAL' }, ctx);
        const label = parseLabel(formatted);
        expect(label, `${locale} ${file} ${entity}.${field} leaked raw key`).not.toBe(field);
        expect(label, `${locale} ${file} ${entity}.${field} leaked fields prefix`).not.toBe(`fields.${field}`);
      }
      const eventKind = parseLabel(formatAuditObject({ kind: 'founding' }, makeRealCtx(locale, 'venue_event')));
      expect(eventKind, `${locale} venue_event.kind label`).toBe(LOCALES[locale].content.fields.kind);
    }
  });
});

describe('formatAuditObject enums and AuditList rendering', () => {
  it('localizes every enum and country value from db enums plus outbox dead status across en, ja, and vi', () => {
    const scalarCases: Array<{ entity: string; field: string; values: readonly string[]; lookup: (l: Locale, v: string) => string }> = [
      { entity: 'outbox', field: 'status', values: ['queued', 'done', 'dead'], lookup: (l, v) => (LOCALES[l].audit.outboxStatus as Record<string, string>)[v] ?? '' },
      { entity: 'lottery', field: 'status', values: lotteryStatusEnum.enumValues, lookup: (l, v) => LOCALES[l].audit.lotteryStatus[v as keyof typeof LOCALES.en.audit.lotteryStatus] },
      { entity: 'race_day', field: 'dateStatus', values: dateStatusEnum.enumValues, lookup: (l, v) => LOCALES[l].audit.dateStatusValues[v as keyof typeof LOCALES.en.audit.dateStatusValues] },
      { entity: 'race_day', field: 'status', values: raceDayStatusEnum.enumValues, lookup: (l, v) => LOCALES[l].status[v as keyof typeof LOCALES.en.status] },
      { entity: 'package', field: 'status', values: packageStatusEnum.enumValues, lookup: (l, v) => LOCALES[l].packages.status[v as keyof typeof LOCALES.en.packages.status] },
      { entity: 'order', field: 'status', values: orderStatusEnum.enumValues, lookup: (l, v) => LOCALES[l].orderStatus[v as keyof typeof LOCALES.en.orderStatus] },
      { entity: 'refund', field: 'status', values: refundStatusEnum.enumValues, lookup: (l, v) => LOCALES[l].orderDetail.refundStatus[v as keyof typeof LOCALES.en.orderDetail.refundStatus] },
      { entity: 'resale_listing', field: 'status', values: resaleListingStatusEnum.enumValues, lookup: (l, v) => LOCALES[l].resale.status[v as keyof typeof LOCALES.en.resale.status] },
      { entity: 'venue', field: 'status', values: venueStatusEnum.enumValues, lookup: (l, v) => LOCALES[l].content.options.venueStatus[v as keyof typeof LOCALES.en.content.options.venueStatus] },
      { entity: 'user', field: 'role', values: userRoleEnum.enumValues, lookup: (l, v) => LOCALES[l].roles[v as keyof typeof LOCALES.en.roles] },
      { entity: 'outbox', field: 'kind', values: outboxKindEnum.enumValues, lookup: (l, v) => LOCALES[l].recovery.jobKinds[v as keyof typeof LOCALES.en.recovery.jobKinds] },
      { entity: 'venue_event', field: 'kind', values: eventKindEnum.enumValues, lookup: (l, v) => LOCALES[l].content.options.eventKind[v as keyof typeof LOCALES.en.content.options.eventKind] },
      { entity: 'horse', field: 'country', values: countryEnum.enumValues, lookup: (l, v) => LOCALES[l].content.options.country[v as keyof typeof LOCALES.en.content.options.country] },
      { entity: 'horse', field: 'sex', values: horseSexEnum.enumValues, lookup: (l, v) => LOCALES[l].content.options.sex[v as keyof typeof LOCALES.en.content.options.sex] },
      { entity: 'horse', field: 'silkPattern', values: silkPatternEnum.enumValues, lookup: (l, v) => LOCALES[l].content.options.silk[v as keyof typeof LOCALES.en.content.options.silk] },
      { entity: 'venue', field: 'direction', values: directionEnum.enumValues, lookup: (l, v) => LOCALES[l].content.options.direction[v as keyof typeof LOCALES.en.content.options.direction] },
      { entity: 'venue', field: 'organiser', values: organiserEnum.enumValues, lookup: (l, v) => LOCALES[l].content.options.organiser[v as keyof typeof LOCALES.en.content.options.organiser] },
    ];
    for (const locale of ['en', 'ja', 'vi'] as const) {
      for (const c of scalarCases) {
        const ctx = makeRealCtx(locale, c.entity);
        for (const v of c.values) {
          const out = formatAuditObject({ [c.field]: v }, ctx);
          expect(out, `${locale} ${c.entity}.${c.field}=${v}`).toContain(`: ${c.lookup(locale, v)}`);
        }
      }
      const vCtx = makeRealCtx(locale, 'venue');
      for (const s of venueSurfaceEnum.enumValues) {
        expect(formatAuditObject({ surface: [s] }, vCtx), `${locale} surface=${s}`).toContain(LOCALES[locale].content.options.surface[s]);
      }
      for (const d of disciplineEnum.enumValues) {
        expect(formatAuditObject({ disciplines: [d] }, vCtx), `${locale} disciplines=${d}`).toContain(LOCALES[locale].content.options.discipline[d]);
      }
    }
    expect(formatAuditObject({ status: 'dead' }, makeRealCtx('en', 'outbox'))).toBe('Status: Stopped');
    expect(formatAuditObject({ status: 'dead' }, makeRealCtx('ja', 'outbox'))).toBe('状態: 停止');
    expect(formatAuditObject({ status: 'dead' }, makeRealCtx('vi', 'outbox'))).toBe('Trạng thái: Đã dừng');
  });
});

describe('AuditList rendering', () => {
  it('renders AuditList with localized dead/content values and keyboard-focusable technical payload pre', async () => {
    const items: AuditLogItem[] = [
      {
        id: 1, actorId: 'u1', actorName: 'Admin', action: 'outbox.retry', entity: 'outbox', entityId: '42',
        before: { status: 'dead' }, after: { status: 'queued', kind: 'send_refund' }, createdAt: new Date('2027-05-30T12:00:00Z'),
      },
      {
        id: 2, actorId: 'u1', actorName: 'Admin', action: 'venue.update', entity: 'venue', entityId: '7',
        before: { status: 'active', direction: 'left', surface: ['turf'] },
        after: { status: 'suspended', disciplines: ['gallop'], organiser: 'JRA', country: 'JP' },
        createdAt: new Date('2027-05-30T12:05:00Z'),
      },
    ];
    const messages = await loadMessages('ja');
    const html = renderToStaticMarkup(createElement(Provider, { locale: 'ja', messages, timeZone: 'Asia/Tokyo' }, createElement(AuditList, { items })));
    expect(html).toContain('停止');
    expect(html).not.toContain(': dead');
    expect(html).toContain('馬場');
    expect(html).toContain('左回り');
    expect(html).toContain('休止中');
    expect(html).toContain('JRA（中央競馬）');
    expect(html).toMatch(/<pre[^>]*tabindex="0"/);
  });
});
