import { useLocale } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { resolveProperName } from '@/ui/proper-name';

export interface AdminProperNameProps {
  nameEn: string;
  nameJa?: string | null;
  layout?: 'inline' | 'stacked';
  locale?: Locale;
  className?: string;
}

export function AdminProperName({
  nameEn,
  nameJa,
  layout = 'inline',
  locale,
  className,
}: AdminProperNameProps) {
  const currentLocale = useLocale() as Locale;
  const resolved = resolveProperName({
    nameEn,
    nameJa,
    locale: locale ?? currentLocale,
  });

  const needsPrimaryLangAttr = resolved.primaryLang !== (locale ?? currentLocale);
  const secondaryClasses =
    layout === 'stacked'
      ? 'mt-0.5 block text-[0.9rem] font-normal text-muted'
      : 'mt-0.5 block text-[0.9rem] font-normal text-muted min-[900px]:mt-0 min-[900px]:ml-2 min-[900px]:inline';

  return (
    <span className={className}>
      <span lang={needsPrimaryLangAttr ? resolved.primaryLang : undefined}>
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
