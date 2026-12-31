import { switchAccountForTransferAction } from '@/app/[locale]/tickets/transfer-invite-actions';
import { useTranslations } from 'next-intl';
import type { TransferInvitePageData } from '@/app/[locale]/tickets/transfer/[token]/transfer-page-data';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatRaceDate, formatStart } from '@/lib/dates';
import { standNameKey } from '@/lib/stand-names';
import { formatReadableTimeZoneAbbr, formatViewerTimeWithZone } from '@/lib/timezone-display';
import { buttonClasses } from '@/ui/button';
import { Reveal } from '@/ui/motion';
import { ProperName } from '@/ui/proper-name';
import { SubmitButton } from '@/ui/submit-button';
import { formatTransferDateTime } from './format-transfer-time';
import { TransferInviteActions } from './transfer-invite-actions';
import { resolveInviteViewKind, type InviteViewKind } from './transfer-invite-state';

function InviteEventDetails({
  data,
  locale,
}: {
  data: TransferInvitePageData;
  locale: Locale;
}) {
  const t = useTranslations('transfer.invite');
  const tCourse = useTranslations('common.course');
  const preview = data.preview!;
  const event = preview.eventSummary;
  const start = formatStart(event.firstRaceAt, event.venueTimezone, locale);
  const tzAbbr = formatReadableTimeZoneAbbr(event.firstRaceAt, event.venueTimezone, locale);
  const standName = tCourse(standNameKey(event.standCode, data.venueDirection));
  const seatText =
    event.standKind === 'reserved' && event.seatLabel ? event.seatLabel : t('generalAdmission');
  const senderName = preview.senderDisplayName || t('unknownSender');
  const expiresText = formatTransferDateTime(preview.expiresAt, event.venueTimezone, locale);

  return (
    <dl className="grid grid-cols-1 gap-4 border-t border-rule pt-5 min-[560px]:grid-cols-2">
      <div>
        <dt className="text-[max(16px,0.9rem)] text-muted">{t('raceDayLabel')}</dt>
        <dd className="mt-0.5 text-base font-semibold text-ink">
          {formatRaceDate(event.onDate, locale)} · {start.local} {tzAbbr}
        </dd>
        {start.viewer ? (
          <dd className="mt-0.5 text-[max(16px,0.9rem)] text-muted">
            {formatViewerTimeWithZone(event.firstRaceAt, locale, start.viewer)}
          </dd>
        ) : null}
      </div>
      <div>
        <dt className="text-[max(16px,0.9rem)] text-muted">{t('venueLabel')}</dt>
        <dd className="mt-0.5 text-base font-semibold text-ink">
          <ProperName nameEn={event.venueNameEn} nameJa={event.venueNameJa} locale={locale} />
        </dd>
      </div>
      <div>
        <dt className="text-[max(16px,0.9rem)] text-muted">{t('standLabel')}</dt>
        <dd className="mt-0.5 text-base font-semibold text-ink">
          {standName} · {t('seatLabel')}: {seatText}
        </dd>
      </div>
      <div>
        <dt className="text-[max(16px,0.9rem)] text-muted">{t('senderLabel')}</dt>
        <dd className="mt-0.5 break-words text-base font-semibold text-ink">{senderName}</dd>
      </div>
      <div className="min-[560px]:col-span-2">
        <dt className="text-[max(16px,0.9rem)] text-muted">{t('expiresLabel')}</dt>
        <dd className="mt-0.5 text-base font-semibold text-ink">{expiresText}</dd>
      </div>
    </dl>
  );
}

function resolveStatusCopy(
  kind: InviteViewKind,
  data: TransferInvitePageData,
  locale: Locale,
  t: ReturnType<typeof useTranslations<'transfer.invite'>>,
): { title: string; body: string } {
  const email = data.preview?.toEmailMasked ?? '';
  const currentEmail = data.viewerCurrentEmailMasked ?? '';
  const time = data.preview
    ? formatTransferDateTime(data.preview.expiresAt, data.preview.eventSummary.venueTimezone, locale)
    : '';
  switch (kind) {
    case 'race_day_cancelled':
      return { title: t('raceDayCancelledTitle'), body: t('raceDayCancelledBody') };
    case 'race_day_closed':
      return { title: t('raceDayClosedTitle'), body: t('raceDayClosedBody') };
    case 'expired':
      return { title: t('expiredTitle'), body: t('expiredBody', { time }) };
    case 'recalled':
      return { title: t('recalledTitle'), body: t('recalledBody') };
    case 'declined':
      return { title: t('declinedTitle'), body: t('declinedBody') };
    case 'accepted':
      return { title: t('acceptedTitle'), body: t('acceptedBody') };
    case 'returned':
      return { title: t('returnedTitle'), body: t('returnedBody') };
    case 'cancelled_by_system':
      return { title: t('systemCancelledTitle'), body: t('systemCancelledBody') };
    case 'signed_out':
      return { title: t('signedOutTitle'), body: t('signedOutBody', { email }) };
    case 'unverified':
      return { title: t('unverifiedTitle'), body: t('unverifiedBody') };
    case 'wrong_account':
      return { title: t('wrongAccountTitle'), body: t('wrongAccountBody', { inviteEmail: email, currentEmail }) };
    case 'is_sender':
      return { title: t('isSenderTitle'), body: t('isSenderBody', { email }) };
    case 'daily_limit':
      return { title: t('dailyLimitTitle'), body: t('dailyLimitBody', { limit: data.dailyLimit }) };
    default:
      return { title: t('notFoundTitle'), body: t('notFoundBody') };
  }
}

export function TransferInviteView({
  data,
  locale,
  switchFailed = false,
}: {
  data: TransferInvitePageData;
  locale: Locale;
  switchFailed?: boolean;
}) {
  const t = useTranslations('transfer');
  const tInvite = useTranslations('transfer.invite');
  const kind = resolveInviteViewKind(data);
  const isAnonymous = !data.viewerCurrentEmailMasked;
  const nextPath = localizedPath(locale, `/tickets/transfer/${encodeURIComponent(data.token)}`);
  const signInHref = `/sign-in?next=${encodeURIComponent(nextPath)}`;
  const signUpHref = `/sign-up?next=${encodeURIComponent(nextPath)}`;
  const verifyHref = `/verify?next=${encodeURIComponent(nextPath)}`;
  const raceTitle = data.preview
    ? locale === 'ja'
      ? (data.raceNameJa ?? data.raceNameEn)
      : data.raceNameEn
    : tInvite('notFoundTitle');
  const copy = resolveStatusCopy(kind, data, locale, tInvite);

  return (
    <Reveal
      as="section"
      variant="rise"
      className="mx-auto max-w-[680px] space-y-6 border-t-2 border-ink bg-surface p-6 min-[640px]:p-8"
    >
      <header className="space-y-2">
        <p className="text-[max(16px,0.9rem)] font-semibold text-muted">{tInvite('eyebrow')}</p>
        <h1 tabIndex={-1} className="text-[clamp(1.75rem,3.5vw,2.35rem)] font-semibold leading-tight text-ink">
          {kind === 'not_found' ? copy.title : raceTitle}
        </h1>
      </header>

      {data.preview ? <InviteEventDetails data={data} locale={locale} /> : null}

      {kind === 'ready' ? (
        <TransferInviteActions token={data.token} locale={locale} canAccept viewerIsDemo={data.viewerIsDemo} />
      ) : kind === 'daily_limit' ? (
        <div className="space-y-5">
          <div className="space-y-2 border-l-4 border-finish pl-4">
            <h2 className="text-[1.25rem] font-semibold text-finish">{copy.title}</h2>
            <p className="max-w-[60ch] text-base text-ink">{copy.body}</p>
          </div>
          <TransferInviteActions token={data.token} locale={locale} canAccept={false} viewerIsDemo={data.viewerIsDemo} />
        </div>
      ) : (
        <div className="space-y-5 border-t border-rule pt-6">
          <div className="space-y-2">
            {kind !== 'not_found' ? <h2 className="text-[1.25rem] font-semibold text-ink">{copy.title}</h2> : null}
            <p className="max-w-[60ch] break-words text-base text-ink">{copy.body}</p>
            {kind === 'not_found' && data.viewerIsDemo ? (
              <p className="max-w-[60ch] text-base text-muted">{tInvite('notFoundDemoHint')}</p>
            ) : null}
            {kind === 'wrong_account' && switchFailed ? (
              <p role="alert" className="max-w-[60ch] border-l-4 border-finish pl-4 text-base font-medium text-finish">
                {tInvite('signOutFailed')}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-3">
            {kind === 'signed_out' ? (
              <>
                <Link href={signInHref} className={buttonClasses('primary')}>{t('signInToAccept')}</Link>
                <Link href={signUpHref} className={buttonClasses('quiet')}>{tInvite('createAccountToAccept')}</Link>
              </>
            ) : kind === 'unverified' ? (
              <Link href={verifyHref} className={buttonClasses('primary')}>{tInvite('verifyNow')}</Link>
            ) : kind === 'wrong_account' ? (
              <form action={switchAccountForTransferAction}>
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="token" value={data.token} />
                <SubmitButton variant="primary" pendingLabel={tInvite('switchingAccount')}>
                  {tInvite('switchAccountAction')}
                </SubmitButton>
              </form>
            ) : kind === 'race_day_closed' || kind === 'race_day_cancelled' || isAnonymous ? (
              <Link href="/season" className={buttonClasses('primary')}>{tInvite('browseSeason')}</Link>
            ) : (
              <Link href="/tickets" className={buttonClasses('primary')}>{tInvite('viewMyTickets')}</Link>
            )}
          </div>
        </div>
      )}
    </Reveal>
  );
}
