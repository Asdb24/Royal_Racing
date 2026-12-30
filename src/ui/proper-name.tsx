import { useLocale } from 'next-intl';
import type { Locale } from '@/i18n/routing';

export interface ResolvedProperName {
  primary: string;
  primaryLang: 'en' | 'ja';
  secondary: string | null;
  secondaryLang: 'ja' | null;
}

export function resolveProperName({
  nameEn,
  nameJa,
  locale,
}: {
  nameEn: string;
  nameJa?: string | null;
  locale: Locale;
}): ResolvedProperName {
  const en = nameEn.trim();
  const ja = nameJa?.trim() || null;

  if (locale === 'ja') {
    if (ja) {
      return { primary: ja, primaryLang: 'ja', secondary: null, secondaryLang: null };
    }
    return { primary: en, primaryLang: 'en', secondary: null, secondaryLang: null };
  }

  if (ja && ja !== en) {
    return { primary: en, primaryLang: 'en', secondary: ja, secondaryLang: 'ja' };
  }
  return { primary: en, primaryLang: 'en', secondary: null, secondaryLang: null };
}

export interface ProperNameProps {
  nameEn: string;
  nameJa?: string | null;
  layout?: 'inline' | 'stacked';
  locale?: Locale;
  className?: string;
}

export function ProperName({
  nameEn,
  nameJa,
  layout = 'inline',
  locale,
  className,
}: ProperNameProps) {
  const currentLocale = useLocale() as Locale;
  const resolved = resolveProperName({
    nameEn,
    nameJa,
    locale: locale ?? currentLocale,
  });

  const needsPrimaryLangAttr = resolved.primaryLang !== (locale ?? currentLocale);
  const secondaryClasses =
    layout === 'stacked'
      ? 'mt-0.5 block text-[max(16px,0.9rem)] font-normal text-muted'
      : 'text-[max(16px,0.9rem)] font-normal text-muted';

  return (
    <span className={className}>
      <span
        lang={needsPrimaryLangAttr ? resolved.primaryLang : undefined}
        className={resolved.secondary && layout === 'inline' ? 'mr-2' : undefined}
      >
        {resolved.primary}
      </span>
      {resolved.secondary && resolved.secondaryLang ? (
        <span lang={resolved.secondaryLang} className={secondaryClasses}>
          {resolved.secondary}
        </span>
      ) : null}
    </span>
  );
}
