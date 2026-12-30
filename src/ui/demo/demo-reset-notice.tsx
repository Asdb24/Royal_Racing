import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { buttonClasses } from '@/ui/button';

export async function DemoResetNotice({ locale }: { locale: Locale }) {
  const t = await getTranslations({ locale, namespace: 'demo' });

  return (
    <section
      aria-labelledby="demo-reset-heading"
      className="mx-auto my-12 w-[min(38rem,100%-36px)] rounded-[6px] border border-rule bg-surface p-6"
    >
      <h1
        id="demo-reset-heading"
        tabIndex={-1}
        className="text-[1.75rem] font-semibold text-ink"
      >
        {t('resetNoticeHeading')}
      </h1>
      <p className="mt-3 text-base text-muted">{t('resetNoticeBody')}</p>
      <div className="mt-6">
        <Link href="/season" className={buttonClasses('primary')}>
          {t('resetNoticeCta')}
        </Link>
      </div>
    </section>
  );
}
