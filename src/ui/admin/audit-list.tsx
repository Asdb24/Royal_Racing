import { useTranslations } from 'next-intl';
import type { AuditLogItem } from '@/modules/admin';

function formatAuditEntryValue(key: string, val: unknown): string {
  if (val === null || val === undefined) return '-';
  if (key === 'refundPartialBps' && typeof val === 'number') {
    return `${key}: ${Math.round(val / 100)}%`;
  }
  return `${key}: ${typeof val === 'object' ? JSON.stringify(val) : String(val)}`;
}

function formatAuditValue(value: Record<string, unknown> | null): string {
  if (!value || Object.keys(value).length === 0) return '-';
  return Object.entries(value)
    .map(([key, val]) => formatAuditEntryValue(key, val))
    .join(', ');
}

function formatUtcTimestamp(date: Date): string {
  return `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

const KNOWN_ENTITIES = new Set([
  'settings', 'user', 'race_day', 'order', 'refund', 'outbox',
  'venue', 'venue_event', 'horse', 'jockey', 'import',
]);

const ACTION_KEYS = {
  'settings.update': 'settings_update',
  'user.change_role': 'user_change_role',
  'user.grant_admin_cli': 'user_grant_admin_cli',
  'race_day.status': 'race_day_status',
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
} as const;

export function AuditList({ items }: { items: readonly AuditLogItem[] }) {
  const t = useTranslations('admin.audit');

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
        className="hidden border-b border-rule py-3 text-[0.9rem] font-semibold text-muted min-[900px]:grid min-[900px]:grid-cols-[12.5rem_10rem_12rem_9rem_minmax(0,1fr)] min-[900px]:gap-4"
      >
        <span>{t('table.time')}</span>
        <span>{t('table.actor')}</span>
        <span>{t('table.action')}</span>
        <span>{t('table.target')}</span>
        <span>{t('table.changes')}</span>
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
          return (
            <li
              key={item.id}
              className="grid grid-cols-1 gap-2 border-b border-rule py-4 min-[900px]:grid-cols-[12.5rem_10rem_12rem_9rem_minmax(0,1fr)] min-[900px]:gap-4"
            >
              <time
                dateTime={item.createdAt.toISOString()}
                className="text-[0.9rem] text-muted tabular-nums"
              >
                {formatUtcTimestamp(item.createdAt)}
              </time>
              <span className="break-words text-base text-ink" dir="auto">
                {actorLabel}
              </span>
              <span className="text-base font-medium text-ink">
                {actionLabel}
              </span>
              <span className="break-all text-[0.9rem] text-muted">
                {entityLabel} #{item.entityId}
              </span>
              <div className="flex min-w-0 flex-col gap-1 text-[0.9rem]">
                <p className="break-words text-muted">
                  <span className="font-semibold text-ink">{t('beforeLabel')}: </span>
                  {formatAuditValue(item.before)}
                </p>
                <p className="break-words text-ink">
                  <span className="font-semibold">{t('afterLabel')}: </span>
                  {formatAuditValue(item.after)}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
