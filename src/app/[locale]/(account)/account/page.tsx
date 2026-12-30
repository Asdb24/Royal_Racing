import { headers } from 'next/headers';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import { routing, type Locale } from '@/i18n/routing';
import { getSharedAuth } from '@/modules/identity';
import { ChangePasswordForm } from '@/ui/account/change-password-form';
import { DeleteAccountForm } from '@/ui/account/delete-account-form';
import { ProfileForm } from '@/ui/account/profile-form';
import { AccountAlertsSection } from '@/ui/alerts/account-alerts-section';
import { SessionsList, type SessionViewItem } from '@/ui/account/sessions-list';
import { SubmitButton } from '@/ui/account/submit-button';
import { summarizeUserAgent } from '@/ui/account/user-agent';
import { buttonClasses } from '@/ui/button';
import { AccountWaitlistSection } from '@/ui/waitlist';
import { SellerAccountResaleSection } from '@/ui/resale/seller-account-section';
import { buildSignInRedirect } from '../_actions/next-target';
import { signOutAction } from '../_actions/profile-actions';
import { buildAccountMetadata, firstParam, getCurrentViewer } from '../account-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAccountMetadata(resolved, '/account', 'account.profile');
}

function formatSessionDate(value: Date | string, locale: Locale): string {
  const date = value instanceof Date ? value : new Date(value);
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

async function loadSessions(
  headerList: Headers,
  locale: Locale,
  unknownFallback: string,
): Promise<SessionViewItem[] | null> {
  const auth = getSharedAuth(db());
  try {
    const [current, list] = await Promise.all([
      auth.api.getSession({ headers: headerList }),
      auth.api.listSessions({ headers: headerList }),
    ]);
    if (!current?.session) return null;
    const currentId = current.session.id;
    const sorted = [...list].sort((a, b) => {
      if (a.id === currentId) return -1;
      if (b.id === currentId) return 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return sorted.map((item) => ({
      id: item.id,
      deviceLabel: summarizeUserAgent(item.userAgent, unknownFallback),
      createdAtLabel: formatSessionDate(item.createdAt, locale),
      expiresAtLabel: formatSessionDate(item.expiresAt, locale),
      isCurrent: item.id === currentId,
    }));
  } catch {
    return null;
  }
}

function AccountQuickLinks({ ticketsHeading, ticketsIntro, ballotHeading, ballotIntro }: {
  ticketsHeading: string; ticketsIntro: string; ballotHeading: string; ballotIntro: string;
}) {
  return (
    <>
      <section aria-labelledby="my-tickets-heading" className="flex flex-wrap items-center justify-between gap-4 border-t border-rule pt-8">
        <div className="min-w-0">
          <h2 id="my-tickets-heading" className="text-[1.4rem] font-semibold text-ink">{ticketsHeading}</h2>
          <p className="mt-1 text-base text-muted">{ticketsIntro}</p>
        </div>
        <Link href="/tickets" transitionTypes={['nav-forward']} className={buttonClasses('primary')}>{ticketsHeading}</Link>
      </section>
      <section aria-labelledby="my-ballots-heading" className="flex flex-wrap items-center justify-between gap-4 border-t border-rule pt-8">
        <div className="min-w-0">
          <h2 id="my-ballots-heading" className="text-[1.4rem] font-semibold text-ink">{ballotHeading}</h2>
          <p className="mt-1 text-base text-muted">{ballotIntro}</p>
        </div>
        <Link href="/ballot" transitionTypes={['nav-forward']} className={buttonClasses('quiet')}>{ballotHeading}</Link>
      </section>
    </>
  );
}

export default async function AccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const { viewer, hadCookie } = await getCurrentViewer();
  if (!viewer) {
    redirect(
      buildSignInRedirect(
        locale,
        localizedPath(locale, '/account'),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const [t, tShared, tDemo, headerList] = await Promise.all([
    getTranslations({ locale, namespace: 'account.profile' }),
    getTranslations({ locale, namespace: 'account.shared' }),
    getTranslations({ locale, namespace: 'demo' }),
    headers(),
  ]);
  const sessions = await loadSessions(headerList, locale, t('unknownDevice'));
  if (!sessions) {
    redirect(
      buildSignInRedirect(
        locale,
        localizedPath(locale, '/account'),
        'session-expired',
      ),
    );
  }
  const passwordChangedMessage =
    firstParam(query.passwordChanged) === '1' ? t('passwordChanged') : undefined;

  return (
    <div className="space-y-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1
            tabIndex={-1}
            className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink"
          >
            {t('heading')}
          </h1>
          <p className="mt-2 break-words text-base text-muted">
            <span dir="auto" className="font-medium text-ink">
              {viewer.name}
            </span>
          </p>
          <p className="mt-1 text-base text-muted">{viewer.isDemo ? t('introDemo') : t('intro')}</p>
        </div>

        <form action={signOutAction}>
          <input type="hidden" name="locale" value={locale} />
          <SubmitButton
            label={t('signOut')}
            pendingLabel={tShared('working')}
            variant="quiet"
          />
        </form>
      </div>

      <AccountWaitlistSection userId={viewer.id} viewerIsDemo={viewer.isDemo === true} locale={locale} />

      <AccountQuickLinks
        ticketsHeading={t('ticketsLink')}
        ticketsIntro={t('ticketsIntro')}
        ballotHeading={t('ballotLink')}
        ballotIntro={t('ballotIntro')}
      />

      <SellerAccountResaleSection userId={viewer.id} locale={locale} />

      <section
        id="profile"
        tabIndex={-1}
        aria-labelledby="profile-heading"
        className="border-t border-rule pt-8"
      >
        <h2 id="profile-heading" className="text-[1.4rem] font-semibold text-ink">
          {t('profileSectionHeading')}
        </h2>
        <ProfileForm
          initialName={viewer.name}
          email={viewer.email}
          emailVerified={viewer.emailVerified}
          initialMailLocale={viewer.locale}
        />
      </section>

      <AccountAlertsSection userId={viewer.id} emailVerified={viewer.emailVerified} locale={locale} />

      {viewer.isDemo ? (
        <section
          aria-labelledby="demo-session-heading"
          className="border-t border-rule pt-8"
        >
          <h2 id="demo-session-heading" className="text-[1.4rem] font-semibold text-ink">
            {tDemo('accountSessionTitle')}
          </h2>
          <p className="mt-2 text-base text-muted">{tDemo('accountSessionBody')}</p>
        </section>
      ) : (
        <>
          <section
            id="password"
            tabIndex={-1}
            aria-labelledby="password-heading"
            className="border-t border-rule pt-8"
          >
            <h2 id="password-heading" className="text-[1.4rem] font-semibold text-ink">
              {t('passwordSectionHeading')}
            </h2>
            <ChangePasswordForm initialSuccessMessage={passwordChangedMessage} />
          </section>

          <section
            id="devices"
            tabIndex={-1}
            aria-labelledby="devices-heading"
            className="border-t border-rule pt-8"
          >
            <h2 id="devices-heading" className="text-[1.4rem] font-semibold text-ink">
              {t('sessionsSectionHeading')}
            </h2>
            <p className="mt-2 text-sm text-muted">{t('sessionsIntro')}</p>
            <SessionsList sessions={sessions} />
          </section>

          <section
            id="delete-account"
            tabIndex={-1}
            aria-labelledby="delete-heading"
            className="border-t border-rule pt-8"
          >
            <h2 id="delete-heading" className="text-[1.4rem] font-semibold text-finish">
              {t('deleteSectionHeading')}
            </h2>
            <p className="mt-2 text-base text-muted">{t('deleteIntro')}</p>
            <DeleteAccountForm />
          </section>
        </>
      )}
    </div>
  );
}
