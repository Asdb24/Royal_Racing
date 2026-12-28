'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';

const linkClasses =
  'inline-flex shrink-0 items-center whitespace-nowrap rounded-lg border border-white/75 px-2.5 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-white hover:text-ink';

function LocaleSwitchLink({
  targetLocale,
  label,
}: {
  targetLocale: Locale;
  label: string;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const href = query ? `${pathname}?${query}` : pathname;

  return (
    <Link href={href} locale={targetLocale} lang={targetLocale} className={linkClasses}>
      {label}
    </Link>
  );
}

export function LocaleSwitch() {
  const locale = useLocale();
  const t = useTranslations('nav');
  const targetLocale: Locale = locale === 'vi' ? 'en' : 'vi';
  const label = targetLocale === 'en' ? t('switchToEn') : t('switchToVi');

  return (
    <Suspense
      fallback={
        <Link href="/" locale={targetLocale} lang={targetLocale} className={linkClasses}>
          {label}
        </Link>
      }
    >
      <LocaleSwitchLink targetLocale={targetLocale} label={label} />
    </Suspense>
  );
}
