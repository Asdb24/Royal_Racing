import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { alertFlagColumnSql, signAlertUnsubToken, type RaceAlertChangeInfo, type RaceAlertEvent } from '@/modules/alerts';
import { loadPrimaryRaceName, type Locale } from '@/modules/invoicing';
import { raceAlertMail } from './alert-mails';
import { formatMailDateTime } from './format-datetime';
import { isSuppressedDemoEmail } from './guard';
import type { Mailer } from './templates';

export interface AlertMailHandlerDeps {
  db: Db;
  mailer: Mailer;
  siteUrl: string;
  authSecret: string;
}

function isAlertEvent(raw: unknown): raw is RaceAlertEvent {
  return raw === 'on_sale' || raw === 'date_confirmed' || raw === 'time_changed';
}

function localeUrl(siteUrl: string, locale: Locale, pathname: string): string {
  return `${siteUrl.replace(/\/+$/, '')}${locale === 'en' ? '' : `/${locale}`}${pathname}`;
}

async function loadAlertMailTarget(
  db: Db,
  userId: string,
  event: RaceAlertEvent,
  raceDayId: number,
  actorIsDemo: boolean,
) {
  const [user] = await queryRows<{ id: string; name: string; email: string; email_verified: boolean; locale: Locale; is_demo: boolean }>(
    db, sql`SELECT id, name, email, email_verified, locale, is_demo FROM users WHERE id = ${userId} LIMIT 1`,
  );
  if (!user || !user.email_verified || Boolean(user.is_demo) !== actorIsDemo || isSuppressedDemoEmail(user.email)) return null;
  const [day] = await queryRows<{ id: number; slug: string; status: string; on_date: string; venue_name_en: string; venue_name_ja: string | null; venue_timezone: string }>(
    db,
    sql`SELECT rd.id, rd.slug, rd.status, rd.on_date::text AS on_date, v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.timezone AS venue_timezone FROM race_days rd JOIN venues v ON v.id = rd.venue_id WHERE rd.id = ${raceDayId} LIMIT 1`,
  );
  if (!day || day.status === 'finished' || day.status === 'cancelled') return null;
  if (event === 'on_sale' && day.status !== 'on_sale') return null;
  const flagCol = alertFlagColumnSql(event);
  const [activeAlert] = await queryRows<{ id: number }>(
    db,
    sql`
      SELECT ra.id FROM race_alerts ra
      WHERE ra.user_id = ${userId}
        AND (ra.race_day_id = ${raceDayId} OR ra.race_series_id IN (SELECT r.series_id FROM races r WHERE r.race_day_id = ${raceDayId}))
        AND ${flagCol} = true
      ORDER BY (ra.race_day_id IS NOT NULL) DESC, ra.id ASC LIMIT 1
    `,
  );
  return activeAlert ? { user, day, alertId: Number(activeAlert.id) } : null;
}

export async function handleRaceAlertMail(
  deps: AlertMailHandlerDeps,
  payload: Record<string, unknown>,
): Promise<void> {
  const { userId, event, raceDayId, changes } = payload;
  if (typeof userId !== 'string' || !userId || !isAlertEvent(event) || typeof raceDayId !== 'number') {
    throw new Error('Invalid race_alert_mail payload');
  }
  const target = await loadAlertMailTarget(deps.db, userId, event, raceDayId, payload.actorIsDemo === true);
  if (!target) return;

  const { user, day, alertId } = target;
  const token = signAlertUnsubToken({ alertId, userId }, deps.authSecret);
  const unsubUrl = localeUrl(deps.siteUrl, user.locale, `/alerts/unsubscribe?token=${encodeURIComponent(token)}`);
  const apiPostUrl = `${deps.siteUrl.replace(/\/+$/, '')}/api/alerts/unsubscribe?token=${encodeURIComponent(token)}`;
  const venueLoc = { en: day.venue_name_en, ja: day.venue_name_ja ?? day.venue_name_en, vi: day.venue_name_en };
  const raceLoc = await loadPrimaryRaceName(deps.db, raceDayId, venueLoc);
  const changeInfo = changes && typeof changes === 'object' && !Array.isArray(changes) ? (changes as RaceAlertChangeInfo) : undefined;

  const content = raceAlertMail(user.locale, {
    event, name: user.name,
    venue: user.locale === 'ja' ? venueLoc.ja : venueLoc.en,
    raceName: user.locale === 'ja' ? raceLoc.ja : raceLoc.en,
    date: day.on_date,
    oldTime: changeInfo?.oldFirstRaceAt ? formatMailDateTime(changeInfo.oldFirstRaceAt, day.venue_timezone, user.locale) : '',
    newTime: changeInfo?.newFirstRaceAt ? formatMailDateTime(changeInfo.newFirstRaceAt, day.venue_timezone, user.locale) : '',
    raceDayUrl: localeUrl(deps.siteUrl, user.locale, `/race-days/${day.slug}`),
    unsubUrl,
  });
  await deps.mailer.send({
    to: user.email, ...content,
    headers: { 'List-Unsubscribe': `<${apiPostUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  });
}
