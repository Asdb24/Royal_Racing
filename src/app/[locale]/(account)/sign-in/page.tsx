import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { isDemoMode } from '@/env';
import { localizedPath } from '@/i18n/paths';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { SignInForm } from '@/ui/account/sign-in-form';
import { DemoRolePicker } from '@/ui/demo';
import { FormStatusBanner } from '@/ui/form-error';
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
  return buildAccountMetadata(resolved, '/sign-in', 'account.signIn');
}

export default async function SignInPage({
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

  const t = await getTranslations({ locale, namespace: 'account.signIn' });
  const nextPath = nextRaw ? resolvePostAuthPath(nextRaw, locale) : '';
  const signUpHref = nextPath
    ? `/sign-up?next=${encodeURIComponent(nextPath)}`
    : '/sign-up';

  const statusMessage =
    firstParam(query.reset) === '1'
      ? t('resetSuccess')
      : firstParam(query.deleted) === '1'
        ? t('deletedSuccess')
        : firstParam(query.reason) === 'session-expired'
          ? t('sessionExpiredNotice')
          : undefined;

  return (
    <section aria-labelledby="signin-heading">
      <h1
        id="signin-heading"
        tabIndex={-1}
        className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink"
      >
        {t('heading')}
      </h1>
      <p className="mt-3 text-base text-muted">{t('intro')}</p>

      {statusMessage ? (
        <div className="mt-5">
          <FormStatusBanner message={statusMessage} />
        </div>
      ) : null}

      <SignInForm nextPath={nextPath} />

      {isDemoMode() ? <DemoRolePicker compact nextPath={nextPath} /> : null}

      <p className="mt-6 border-t border-rule pt-5 text-base text-muted">
        {t('noAccountPrompt')}{' '}
        <Link
          href={signUpHref}
          className="inline-flex min-h-[44px] items-center font-medium text-ink underline hover:text-turf"
        >
          {t('createAccountLink')}
        </Link>
      </p>
    </section>
  );
}
