import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { isDemoMode } from '@/env';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { SignUpForm } from '@/ui/account/sign-up-form';
import { resolvePostAuthPath } from '../_actions/next-target';
import {
  buildAccountMetadata,
  firstParam,
  getCurrentViewer,
} from '../account-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAccountMetadata(resolved, '/sign-up', 'account.signUp');
}

export default async function SignUpPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const nextRaw = firstParam(query.next);
  const { viewer } = await getCurrentViewer();
  if (viewer) {
    redirect(nextRaw ? resolvePostAuthPath(nextRaw, locale) : localizedPath(locale, '/account'));
  }

  const t = await getTranslations({ locale, namespace: 'account.signUp' });
  const nextPath = nextRaw ? resolvePostAuthPath(nextRaw, locale) : '';
  const signInHref = nextPath
    ? `/sign-in?next=${encodeURIComponent(nextPath)}`
    : '/sign-in';

  return (
    <section aria-labelledby="signup-heading">
      <h1
        id="signup-heading"
        tabIndex={-1}
        className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink"
      >
        {t('heading')}
      </h1>
      <p className="mt-3 text-base text-muted">{t('intro')}</p>

      {isDemoMode() ? (
        <div className="mt-5 rounded-[6px] border border-rule bg-mist px-4 py-3 text-sm text-ink">
          <p className="font-semibold text-ink">{t('demoNoticeTitle')}</p>
          <p className="mt-1 text-muted">{t('demoNoticeBody')}</p>
        </div>
      ) : null}

      <SignUpForm nextPath={nextPath} />

      <p className="mt-6 border-t border-rule pt-5 text-base text-muted">
        {t('haveAccountPrompt')}{' '}
        <Link
          href={signInHref}
          className="inline-flex min-h-[44px] items-center font-medium text-ink underline hover:text-turf"
        >
          {t('signInLink')}
        </Link>
      </p>
    </section>
  );
}
