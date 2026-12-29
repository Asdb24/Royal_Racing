import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { localizedPath } from '@/i18n/paths';
import { routing } from '@/i18n/routing';
import { PageTransition } from '@/ui/page-transition';
import { CancelTicketPageView } from '@/ui/tickets/cancel-ticket-page-view';
import { buildSignInRedirect } from '../../../(account)/_actions/next-target';
import { getCurrentViewer } from '../../../(account)/account-page-data';
import { cancelTicketFormAction } from '../../cancel-form-action';
import { loadTicketForCancelPage } from '../../cancel-page-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const t = await getTranslations({ locale, namespace: 'tickets' });
  return {
    title: t('cancelPage.metaTitle'),
    robots: { index: false, follow: false },
  };
}

function firstParam(val: string | string[] | undefined): string | null {
  if (typeof val === 'string') return val;
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  return null;
}

export default async function CancelTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale: rawLocale, code }, query] = await Promise.all([params, searchParams]);
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const { viewer, hadCookie } = await getCurrentViewer();
  if (!viewer) {
    redirect(
      buildSignInRedirect(
        locale,
        localizedPath(locale, `/tickets/${encodeURIComponent(code)}/cancel`),
        hadCookie ? 'session-expired' : undefined,
      ),
    );
  }

  const ticket = await loadTicketForCancelPage(viewer.id, code);
  if (!ticket) notFound();

  const amountChanged = firstParam(query.changed) === '1';
  const errorCode = firstParam(query.error);

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1120px,100%-36px)] py-8 min-[900px]:w-[min(1120px,100%-48px)] min-[900px]:py-12">
        <CancelTicketPageView
          ticket={ticket}
          locale={locale}
          amountChanged={amountChanged}
          errorCode={errorCode}
          formAction={cancelTicketFormAction}
        />
      </div>
    </PageTransition>
  );
}
