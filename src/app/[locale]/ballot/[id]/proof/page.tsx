import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { buildPageMetadata } from '@/i18n/metadata';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { formatRaceDate } from '@/lib/dates';
import { getCachedRaceDay } from '@/lib/page-data';
import { getBallotProof, verifyBallotProof } from '@/modules/ballot';
import { BallotProofDetails, BallotProofVerifier, formatBallotDateTime } from '@/ui/ballot';
import { PageTransition } from '@/ui/page-transition';
import { ProperName } from '@/ui/proper-name';

export const dynamic = 'force-dynamic';

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const num = Number.parseInt(raw, 10);
  return isPgId(num) ? num : null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, id } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const parsedId = parseId(id);
  const t = await getTranslations({ locale, namespace: 'ballot.meta' });
  if (!parsedId) {
    return { title: t('title'), robots: { index: false, follow: false } };
  }
  return {
    ...buildPageMetadata({
      locale,
      pathname: `/ballot/${parsedId}/proof`,
      title: t('proofTitle', { id: parsedId }),
      description: t('proofDescription', { id: parsedId }),
    }),
    robots: { index: false, follow: false },
  };
}

export default async function BallotProofPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = hasLocale(routing.locales, rawLocale) ? rawLocale : routing.defaultLocale;
  const lotteryId = parseId(id);
  if (!lotteryId) notFound();

  const proof = await getBallotProof(db(), lotteryId);
  if (!proof) notFound();

  const [tProof, tStands, day] = await Promise.all([
    getTranslations({ locale, namespace: 'ballot.proof' }),
    getTranslations({ locale, namespace: 'common.course.stands' }),
    getCachedRaceDay(proof.raceDaySlug),
  ]);

  const serverVerdict = verifyBallotProof(proof);
  const winners = proof.entries.filter((e) => e.result === 'won');
  const winningTickets = winners.reduce((sum, e) => sum + e.quantity, 0);
  const claimClosedAtDraw =
    proof.status === 'completed' &&
    proof.claimEndsAt !== null &&
    new Date(proof.claimEndsAt).getTime() <= new Date(proof.drawnAt).getTime();

  const standLabels: Record<string, string> = {
    bend: tStands('bend'),
    main: tStands('main'),
    finish: tStands('finish'),
    standing: tStands('standing'),
  };

  return (
    <PageTransition>
      <div className="mx-auto w-[min(1040px,100%-36px)] space-y-8 py-8 min-[900px]:w-[min(1040px,100%-48px)] min-[900px]:py-12">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Link
            href="/ballot"
            className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
          >
            {tProof('backToBallots')}
          </Link>
          <Link
            href={`/race-days/${proof.raceDaySlug}`}
            className="inline-flex min-h-[44px] items-center text-base font-medium text-ink underline hover:text-turf"
          >
            {tProof('backToRaceDay')}
          </Link>
        </div>

        <header className="space-y-2">
          <h1 tabIndex={-1} className="text-[clamp(2rem,4vw,2.75rem)] font-semibold text-ink">
            {tProof('heading')}
          </h1>
          {day ? (
            <p className="text-base text-muted tabular-nums">
              <ProperName nameEn={day.venue.nameEn} nameJa={day.venue.nameJa} locale={locale} />
              {' · '}
              {formatRaceDate(day.onDate, locale)}
              {' · '}
              {formatBallotDateTime(proof.drawnAt, locale, day.venue.timezone)}
            </p>
          ) : (
            <p className="text-base text-muted tabular-nums">
              {formatBallotDateTime(proof.drawnAt, locale)}
            </p>
          )}
        </header>

        <section aria-labelledby="plain-summary-heading" className="space-y-4">
          <h2 id="plain-summary-heading" className="text-[1.4rem] font-semibold text-ink">
            {tProof('plainSummaryHeading')}
          </h2>
          <p className="rr-prose text-base font-medium text-ink">
            {tProof('plainOutcome', {
              winners: winners.length,
              total: proof.entries.length,
              winningTickets,
            })}
          </p>
          {claimClosedAtDraw ? (
            <p className="rr-prose border-l-4 border-field bg-mist px-4 py-3 text-base text-ink">
              {tProof('claimClosedAtDraw')}
            </p>
          ) : null}

          <div className="space-y-2 pt-2">
            <h3 className="text-[1.15rem] font-semibold text-ink">{tProof('howItWorksHeading')}</h3>
            <ol className="rr-prose list-decimal space-y-2 pl-6 text-base text-muted">
              <li>{tProof('step1')}</li>
              <li>{tProof('step2')}</li>
              <li>{tProof('step3')}</li>
            </ol>
          </div>
        </section>

        <BallotProofVerifier proof={proof} serverVerdict={serverVerdict} />

        <BallotProofDetails proof={proof} standLabels={standLabels} />
      </div>
    </PageTransition>
  );
}
