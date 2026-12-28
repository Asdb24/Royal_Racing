import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { ForgotForm } from '@/ui/account/forgot-form';
import { buildAccountMetadata } from '../account-page-data';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  return buildAccountMetadata(resolved, '/forgot', 'account.forgot');
}

export default async function ForgotPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'account.forgot' });

  return (
    <section aria-labelledby="forgot-heading">
      <h1
        id="forgot-heading"
        tabIndex={-1}
        className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink"
      >
        {t('heading')}
      </h1>
      <p className="mt-3 text-base text-muted">{t('intro')}</p>

      <ForgotForm />

      <p className="mt-6 border-t border-rule pt-5">
        <Link
          href="/sign-in"
          className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
        >
          {t('signInLink')}
        </Link>
      </p>
    </section>
  );
}
