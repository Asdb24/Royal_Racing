import fs from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import enAdmin from '../../../messages/en/admin.json';
import jaAdmin from '../../../messages/ja/admin.json';
import viAdmin from '../../../messages/vi/admin.json';
import {
  countryEnum,
  directionEnum,
  disciplineEnum,
  eventKindEnum,
  horseSexEnum,
  orderStatusEnum,
  organiserEnum,
  outboxKindEnum,
  raceDayStatusEnum,
  refundStatusEnum,
  resaleListingStatusEnum,
  silkPatternEnum,
  standCodeEnum,
  userRoleEnum,
  venueStatusEnum,
  venueSurfaceEnum,
} from '@/db/schema/enums';
import { loadMessages } from '@/i18n/messages';
import type { Locale } from '@/i18n/routing';
import type { AuditLogItem } from '@/modules/admin';
import { AuditList } from './audit-list';
import { formatAuditObject, type AuditFormatContext } from './format-audit';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const ADMIN_MODULES_DIR = path.join(ROOT, 'src/modules/admin');

const LOCALES = { en: enAdmin.admin, ja: jaAdmin.admin, vi: viAdmin.admin } as const;
const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

type RecordAuditField = { file: string; entity: string; field: string };

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out.sort();
}

function parseTs(absPath: string): ts.SourceFile {
  const text = fs.readFileSync(absPath, 'utf8');
  return ts.createSourceFile(absPath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function propNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

function extractInterfaceKeys(absPath: string, interfaceName: string): string[] {
  const sf = parseTs(absPath);
  const keys: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === interfaceName) {
      for (const m of node.members) {
        if (ts.isPropertySignature(m) && m.name) {
          const name = propNameText(m.name);
          if (name) keys.push(name);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return keys;
}

function extractOutboxChangeKeys(absPath: string): string[] {
  const sf = parseTs(absPath);
  const keys: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertySignature(node) && node.name && propNameText(node.name) === 'onChangeTx') {
      if (node.type && ts.isFunctionTypeNode(node.type)) {
        const changeParam = node.type.parameters[1];
        if (changeParam?.type && ts.isTypeLiteralNode(changeParam.type)) {
          for (const m of changeParam.type.members) {
            if (ts.isPropertySignature(m) && m.name) {
              const name = propNameText(m.name);
              if (name) keys.push(name);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return keys;
}

function extractObjectVarKeys(sf: ts.SourceFile, varName: string): string[] {
  const keys: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === varName) {
      if (node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
        for (const p of node.initializer.properties) {
          if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
            const name = propNameText(p.name);
            if (name) keys.push(name);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return keys;
}

function extractFnReturnKeys(sf: ts.SourceFile, fnName: string): string[] {
  const keys = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === fnName && node.body) {
      const scanReturn = (inner: ts.Node) => {
        if (ts.isReturnStatement(inner) && inner.expression && ts.isObjectLiteralExpression(inner.expression)) {
          for (const p of inner.expression.properties) {
            if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
              const name = propNameText(p.name);
              if (name) keys.add(name);
            }
          }
        }
        ts.forEachChild(inner, scanReturn);
      };
      scanReturn(node.body);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...keys];
}

function extractSpreadKeys(expr: ts.Expression, sf: ts.SourceFile, entity: string, out: Set<string>): void {
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) {
    const targetSf =
      entity === 'venue' && expr.expression.text === 'toVenueComparable'
        ? parseTs(path.join(path.dirname(sf.fileName), 'venue-mappers.ts'))
        : sf;
    for (const k of extractFnReturnKeys(targetSf, expr.expression.text)) out.add(k);
    return;
  }
  if (ts.isParenthesizedExpression(expr) && ts.isConditionalExpression(expr.expression)) {
    extractKeysFromExpr(expr.expression.whenTrue, sf, entity, out);
    extractKeysFromExpr(expr.expression.whenFalse, sf, entity, out);
    return;
  }
  if (ts.isIdentifier(expr) && expr.text === 'summary') {
    const file = path.join(ROOT, 'src/modules/payments/cancel-race-day.ts');
    for (const k of extractInterfaceKeys(file, 'CancelledRaceDaySummary')) out.add(k);
    return;
  }
  if (ts.isIdentifier(expr) && expr.text === 'change' && entity === 'refund') {
    const file = path.join(ROOT, 'src/modules/payments/refund-retry.ts');
    for (const k of extractInterfaceKeys(file, 'RefundRetryChange')) out.add(k);
    return;
  }
  if (ts.isIdentifier(expr) && expr.text === 'change' && entity === 'outbox') {
    const file = path.join(ROOT, 'src/modules/outbox/dead-jobs.ts');
    for (const k of extractOutboxChangeKeys(file)) out.add(k);
  }
}

function extractKeysFromExpr(expr: ts.Expression, sf: ts.SourceFile, entity: string, out: Set<string>): void {
  if (ts.isObjectLiteralExpression(expr)) {
    for (const prop of expr.properties) {
      if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
        const name = propNameText(prop.name);
        if (name) out.add(name);
      } else if (ts.isSpreadAssignment(prop)) {
        extractSpreadKeys(prop.expression, sf, entity, out);
      }
    }
    return;
  }
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression) && expr.expression.text === 'diff') {
    if (entity === 'settings') {
      for (const k of extractObjectVarKeys(sf, 'DEFAULT_SETTINGS')) out.add(k);
      return;
    }
    const fnMap: Record<string, string> = {
      horse: 'toHorseComparable',
      jockey: 'toJockeyComparable',
      venue: 'toVenueComparable',
      venue_event: 'toEventComparable',
    };
    const fn = fnMap[entity];
    if (fn) {
      // The venue mapper lives in its own file, next to the one that writes the audit row.
      const mappers = path.join(path.dirname(sf.fileName), 'venue-mappers.ts');
      const keys = extractFnReturnKeys(entity === 'venue' ? parseTs(mappers) : sf, fn);
      if (keys.length === 0) throw new Error(`No fields found in ${fn}`);
      for (const k of keys) out.add(k);
    }
    return;
  }
  if (ts.isIdentifier(expr) && (expr.text === 'diffBefore' || expr.text === 'diffAfter')) {
    for (const code of standCodeEnum.enumValues) out.add(code);
  }
}

function discoverAuditFields(): { files: string[]; pairs: RecordAuditField[] } {
  const files = new Set<string>();
  const pairs: RecordAuditField[] = [];
  const seen = new Set<string>();
  for (const absPath of walkTsFiles(ADMIN_MODULES_DIR)) {
    if (absPath.endsWith(`${path.sep}audit.ts`)) continue;
    const sf = parseTs(absPath);
    const rel = path.relative(ROOT, absPath).replace(/\\/g, '/');
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'recordAudit') {
        const arg = node.arguments[1];
        if (arg && ts.isObjectLiteralExpression(arg)) {
          let entity = '';
          let beforeExpr: ts.Expression | undefined;
          let afterExpr: ts.Expression | undefined;
          for (const prop of arg.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const name = propNameText(prop.name);
            if (name === 'entity' && ts.isStringLiteral(prop.initializer)) entity = prop.initializer.text;
            if (name === 'before') beforeExpr = prop.initializer;
            if (name === 'after') afterExpr = prop.initializer;
          }
          if (entity) {
            files.add(rel);
            const keys = new Set<string>();
            if (beforeExpr) extractKeysFromExpr(beforeExpr, sf, entity, keys);
            if (afterExpr) extractKeysFromExpr(afterExpr, sf, entity, keys);
            for (const field of keys) {
              const id = `${entity}:${field}`;
              if (!seen.has(id)) {
                seen.add(id);
                pairs.push({ file: rel, entity, field });
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { files: [...files].sort(), pairs };
}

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
      { entity: 'race_day', field: 'status', values: raceDayStatusEnum.enumValues, lookup: (l, v) => LOCALES[l].status[v as keyof typeof LOCALES.en.status] },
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
