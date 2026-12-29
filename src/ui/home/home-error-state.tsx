import { getTranslations } from 'next-intl/server';
import { EmptyState } from '@/ui/empty-state';

export async function HomeErrorState() {
  const t = await getTranslations('loadError');

  return (
    <div className="mx-auto w-[min(1240px,100%-36px)] py-16 min-[900px]:w-[min(1240px,100%-48px)]">
      <EmptyState
        title={t('title')}
        body={t('body')}
        action={{ href: '/', label: t('retry') }}
      />
    </div>
  );
}
