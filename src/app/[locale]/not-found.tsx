import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';

export default async function NotFoundPage() {
  const t = await getTranslations('notFound');

  return (
    <section className="mx-auto max-w-[1240px] px-4 py-14 sm:px-5 sm:py-20 md:px-6 lg:px-10">
      <div className="max-w-[65ch] rounded-[12px] border border-line bg-white p-8 sm:p-10">
        <h1 className="text-3xl font-bold leading-[1.15] tracking-[-0.02em] text-ink sm:text-4xl">
          {t('heading')}
        </h1>
        <p className="mt-4 text-base leading-[1.6] text-ink">
          {t('description')}
        </p>
        <div className="mt-7">
          <Link href="/" className={buttonClasses('primary')}>
            {t('backHome')}
          </Link>
        </div>
      </div>
    </section>
  );
}
