import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import type { AuditLogItem } from '@/modules/admin';
import { CollapsiblePanel } from './collapsible-panel';
import { formatAuditObject, type AuditFormatContext } from './format-audit';
import { formatOperationalDateTime } from './format-operational-time';

const KNOWN_ENTITIES = new Set([
  'settings',
  'user',
  'race_day',
  'order',
  'refund',
  'outbox',
  'venue',
  'venue_event',
  'horse',
  'jockey',
  'import',
  'lottery',
  'package',
  'resale_listing',
]);

const ACTION_KEYS = {
  'settings.update': 'settings_update',
  'user.change_role': 'user_change_role',
  'user.grant_admin_cli': 'user_grant_admin_cli',
  'race_day.status': 'race_day_status',
  'race_day.schedule': 'race_day_schedule',
  'race_day.prices': 'race_day_prices',
  'race_day.gate_open': 'race_day_gate_open',
  'race_day.cancel_start': 'race_day_cancel_start',
  'race_day.cancel_incomplete': 'race_day_cancel_incomplete',
  'race_day.cancel_complete': 'race_day_cancel_complete',
  'order.refund': 'order_refund',
  'refund.retry': 'refund_retry',
  'outbox.retry': 'outbox_retry',
  'venue.create': 'venue_create',
  'venue.update': 'venue_update',
  'venue_event.create': 'venue_event_create',
  'venue_event.update': 'venue_event_update',
  'horse.create': 'horse_create',
  'horse.update': 'horse_update',
  'jockey.create': 'jockey_create',
  'jockey.update': 'jockey_update',
  'import.commit': 'import_commit',
  'lottery.create': 'lottery_create',
  'lottery.draw': 'lottery_draw',
  'package.create': 'package_create',
  'package.update': 'package_update',
  'package.set_days': 'package_set_days',
  'package.status': 'package_status',
  'resale_listing.cancel': 'resale_listing_cancel',
} as const;

type TranslateFn = (key: string, values?: Record<string, string | number>) => string;
type RawTranslator = {
  (key: string, values?: Record<string, string | number>): string;
  has?: (key: string) => boolean;
};
type OptionalAuditItem = AuditLogItem & { currency?: 'USD' | 'JPY' };

function makeSafeTranslator(raw: unknown): TranslateFn {
  const t = raw as RawTranslator;
  return (key, values) => {
    if (typeof t.has === 'function' && !t.has(key)) {
      return key === 'emptyValue' ? '-' : key.replace(/^fields\./, '');
    }
    return values ? t(key, values) : t(key);
  };
}

function makeSimpleTranslator(raw: unknown): (key: string) => string {
  const t = raw as RawTranslator;
  return (key) => {
    if (typeof t.has === 'function' && !t.has(key)) {
      return key;
    }
    return t(key);
  };
}

function formatRawPayload(item: AuditLogItem): string {
  return JSON.stringify(
    { entity: item.entity, entityId: item.entityId, before: item.before, after: item.after },
    null,
    2,
  );
}

export function AuditList({ items }: { items: readonly AuditLogItem[] }) {
  const locale = useLocale() as Locale;
  const t = useTranslations('admin.audit');
  const tStatus = useTranslations('admin.status');
  const tRoles = useTranslations('admin.roles');
  const tStands = useTranslations('admin.stands');
  const tOrderStatus = useTranslations('admin.orderStatus');
  const tRefundStatus = useTranslations('admin.orderDetail.refundStatus');
  const tJobKinds = useTranslations('admin.recovery.jobKinds');
  const tContent = useTranslations('admin.content');
  const tResaleStatus = useTranslations('admin.resale.status');
  const tPackageStatus = useTranslations('admin.packages.status');

  const safeAuditT = makeSafeTranslator(t);
  const technicalLabel = safeAuditT('technicalDetailsLabel');
  const baseCtx: Omit<AuditFormatContext, 'entity' | 'currency'> = {
    locale,
    t: safeAuditT,
    tStatus: makeSimpleTranslator(tStatus),
    tRoles: makeSimpleTranslator(tRoles),
    tStands: makeSimpleTranslator(tStands),
    tOrderStatus: makeSimpleTranslator(tOrderStatus),
    tRefundStatus: makeSimpleTranslator(tRefundStatus),
    tJobKinds: makeSimpleTranslator(tJobKinds),
    tContent: makeSimpleTranslator(tContent),
    tResaleStatus: makeSimpleTranslator(tResaleStatus),
    tPackageStatus: makeSimpleTranslator(tPackageStatus),
  };

  if (items.length === 0) {
    return (
      <p className="border-y border-rule py-8 text-base text-muted">
        {t('noResults')}
      </p>
    );
  }

  return (
    <div className="border-t border-rule">
      <div
        aria-hidden="true"
        className="hidden border-b border-rule py-3 text-sm font-semibold text-muted min-[1200px]:grid min-[1200px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] min-[1200px]:gap-4"
      >
        <span>{t('table.time')}</span>
        <span>{t('table.actor')}</span>
        <span>{t('table.action')}</span>
        <span>{t('table.target')}</span>
      </div>
      <ul className="list-none p-0">
        {items.map((item) => {
          const actorLabel = item.actorId
            ? item.actorName ?? t('unknownActor')
            : t('systemActor');
          const mappedKey = ACTION_KEYS[item.action as keyof typeof ACTION_KEYS];
          const actionLabel = mappedKey ? t(`actions.${mappedKey}`) : item.action;
          const entityLabel = KNOWN_ENTITIES.has(item.entity)
            ? t(`entities.${item.entity}` as 'entities.settings')
            : item.entity;
          const targetText =
            item.entity === 'settings' && item.entityId === 'global'
              ? entityLabel
              : `${entityLabel} #${item.entityId}`;
          const itemCtx: AuditFormatContext = {
            ...baseCtx,
            entity: item.entity,
            currency: (item as OptionalAuditItem).currency,
          };

          return (
            <li
              key={item.id}
              className="grid grid-cols-1 gap-2 border-b border-rule py-4 min-[1200px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] min-[1200px]:gap-4"
            >
              <time
                dateTime={item.createdAt.toISOString()}
                className="text-sm text-muted tabular-nums"
              >
                <span className="font-medium text-ink min-[1200px]:sr-only">
                  {t('table.time')}:{' '}
                </span>
                {formatOperationalDateTime(item.createdAt, locale)}
              </time>
              <span className="min-w-0 break-words text-base text-ink" dir="auto">
                <span className="font-medium text-ink min-[1200px]:sr-only">
                  {t('table.actor')}:{' '}
                </span>
                {actorLabel}
              </span>
              <span className="min-w-0 break-words text-base font-medium text-ink">
                <span className="font-medium text-ink min-[1200px]:sr-only">
                  {t('table.action')}:{' '}
                </span>
                {actionLabel}
              </span>
              <span className="break-all text-sm text-muted">
                <span className="font-medium text-ink min-[1200px]:sr-only">
                  {t('table.target')}:{' '}
                </span>
                {targetText}
              </span>
              <div className="flex min-w-0 flex-col gap-2 text-sm min-[1200px]:col-span-full">
                <span className="font-medium text-ink">
                  {t('table.changes')}
                </span>
                <p className="break-words text-muted">
                  <span className="font-semibold text-ink">{t('beforeLabel')}: </span>
                  {formatAuditObject(item.before, itemCtx)}
                </p>
                <p className="break-words text-ink">
                  <span className="font-semibold">{t('afterLabel')}: </span>
                  {formatAuditObject(item.after, itemCtx)}
                </p>
                <CollapsiblePanel title={technicalLabel}>
                  <p className="break-all text-sm text-muted">
                    {item.entity} #{item.entityId}
                  </p>
                  <pre
                    tabIndex={0}
                    className="mt-2 overflow-x-auto text-sm text-muted focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ink"
                  >
                    {formatRawPayload(item)}
                  </pre>
                </CollapsiblePanel>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
