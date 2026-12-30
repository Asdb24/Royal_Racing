import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { isDemoMode } from '@/env';
import { routing } from '@/i18n/routing';
import { DemoRolePicker } from '@/ui/demo';
import { PageTransition } from '@/ui/page-transition';
import { mayOpenStaffPath } from '../(account)/_actions/demo-next';
import { resolvePostAuthPath } from '../(account)/_actions/next-target';
import { firstParam, getCurrentViewer } from '../(account)/account-page-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  if (!isDemoMode()) {
    return { robots: { index: false, follow: false } };
  }
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'demo' });
  return {
    title: t('metaTitle'),
    description: t('metaDescription'),
    robots: { index: false, follow: false },
  };
}

export default async function DemoPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isDemoMode()) {
    notFound();
  }
  const [{ locale: rawLocale }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const nextRaw = firstParam(query.next);
  const { viewer } = await getCurrentViewer();
  if (viewer && !viewer.isDemo && nextRaw) {
    const target = resolvePostAuthPath(nextRaw, locale);
    if (mayOpenStaffPath(viewer.role, target)) redirect(target);
  }

  const t = await getTranslations({ locale, namespace: 'demo' });
  const nextPath = nextRaw ? resolvePostAuthPath(nextRaw, locale) : '';
  const currentSession = viewer
    ? { isDemo: Boolean(viewer.isDemo), name: viewer.name, email: viewer.email }
    : null;

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1240px,100%-36px)] py-10 min-[900px]:w-[min(1240px,100%-48px)] min-[900px]:py-14">
        <div className="max-w-[52rem]">
          <h1
            tabIndex={-1}
            className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink"
          >
            {t('heading')}
          </h1>
          <p className="mt-3 text-base text-muted">{t('intro')}</p>
        </div>
        <DemoRolePicker nextPath={nextPath} currentSession={currentSession} />
      </div>
    </PageTransition>
  );
}
