import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { VerifyResendForm } from '@/ui/account/verify-resend-form';
import { buttonClasses } from '@/ui/button';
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
  return buildAccountMetadata(resolved, '/verify', 'account.verify');
}

export default async function VerifyPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const nextRaw = firstParam(query.next);
  const nextPath = nextRaw ? resolvePostAuthPath(nextRaw, locale) : '';
  const hasError = firstParam(query.error).length > 0;
  const isDone = firstParam(query.done) === '1';
  const isSent = firstParam(query.sent) === '1';

  if (isDone && !hasError) {
    const { viewer } = await getCurrentViewer();
    if (viewer?.emailVerified) {
      redirect(resolvePostAuthPath(nextRaw, locale));
    }
  }

  const t = await getTranslations({ locale, namespace: 'account.verify' });
  const tShared = await getTranslations({ locale, namespace: 'account.shared' });
  const signInHref = nextPath
    ? `/sign-in?next=${encodeURIComponent(nextPath)}`
    : '/sign-in';

  return (
    <section aria-labelledby="verify-heading">
      <h1
        id="verify-heading"
        tabIndex={-1}
        className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink"
      >
        {hasError
          ? t('invalidLinkTitle')
          : isDone
            ? t('alreadyVerifiedHeading')
            : isSent
              ? t('sentHeading')
              : t('heading')}
      </h1>

      {hasError ? (
        <div
          role="alert"
          className="mt-5 rounded-[6px] border-2 border-finish bg-surface p-4 text-sm text-ink"
        >
          <p className="font-semibold text-finish">{t('invalidLinkTitle')}</p>
          <p className="mt-1">{t('invalidLinkBody')}</p>
        </div>
      ) : isDone ? (
        <>
          <p className="mt-3 text-base text-muted">{t('alreadyVerifiedBody')}</p>
          <div className="mt-6">
            <Link href={signInHref} className={buttonClasses('primary')}>
              {tShared('backToSignIn')}
            </Link>
          </div>
        </>
      ) : isSent ? (
        <p className="mt-3 text-base text-muted">{t('sentBody')}</p>
      ) : null}

      <div className="mt-8 border-t border-rule pt-6">
        <h2 className="text-[1.25rem] font-semibold text-ink">
          {t('resendHeading')}
        </h2>
        <p className="mt-2 text-sm text-muted">{t('resendIntro')}</p>
        <VerifyResendForm nextPath={nextPath} />
      </div>

      {!isDone ? (
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href={signInHref} className={buttonClasses('quiet')}>
            {tShared('backToSignIn')}
          </Link>
        </div>
      ) : null}
    </section>
  );
}
