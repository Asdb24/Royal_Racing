import { getTranslations } from 'next-intl/server';

export default async function HomePage() {
  const t = await getTranslations('home');

  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <h1 className="text-4xl font-bold tracking-tight text-ink">{t('title')}</h1>
      <p className="mt-4 text-lg text-ink">{t('subtitle')}</p>
      <p className="mt-6 text-sm text-ink">{t('demoNotice')}</p>
    </main>
  );
}
