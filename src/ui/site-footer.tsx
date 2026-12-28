import { getTranslations } from 'next-intl/server';

export async function SiteFooter() {
  const t = await getTranslations('footer');

  return (
    <footer className="border-t border-line bg-white text-ink">
      <div className="mx-auto max-w-[1240px] px-4 py-6 text-sm leading-relaxed text-ink sm:px-5 md:px-6 lg:px-10">
        <p>{t('disclaimer')}</p>
      </div>
    </footer>
  );
}
