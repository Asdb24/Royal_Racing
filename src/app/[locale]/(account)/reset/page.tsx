import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { ResetForm } from '@/ui/account/reset-form';
import { buttonClasses } from '@/ui/button';
import { buildAccountMetadata, firstParam } from '../account-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAccountMetadata(resolved, '/reset', 'account.reset');
}

export default async function ResetPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'account.reset' });
  const tShared = await getTranslations({ locale, namespace: 'account.shared' });

  const token = firstParam(query.token).trim();
  const hasError = firstParam(query.error).length > 0 || token.length === 0;

  return (
    <section aria-labelledby="reset-heading">
      <h1
        id="reset-heading"
        tabIndex={-1}
        className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink"
      >
        {hasError ? t('invalidLinkTitle') : t('heading')}
      </h1>

      {hasError ? (
        <>
          <div
            role="alert"
            className="mt-5 rounded-[6px] border-2 border-finish bg-surface p-4 text-sm text-ink"
          >
            <p className="font-semibold text-finish">{t('invalidLinkTitle')}</p>
            <p className="mt-1">{t('invalidLinkBody')}</p>
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/forgot" className={buttonClasses('primary')}>
              {t('requestNewLink')}
            </Link>
            <Link href="/sign-in" className={buttonClasses('quiet')}>
              {tShared('backToSignIn')}
            </Link>
          </div>
        </>
      ) : (
        <>
          <p className="mt-3 text-base text-muted">{t('intro')}</p>
          <ResetForm token={token} />
          <p className="mt-6 border-t border-rule pt-5">
            <Link
              href="/sign-in"
              className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
            >
              {tShared('backToSignIn')}
            </Link>
          </p>
        </>
      )}
    </section>
  );
}
