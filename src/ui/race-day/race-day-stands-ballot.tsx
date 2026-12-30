import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import type { PublicLotterySummary } from '@/modules/ballot';
import type { RaceDayDetail } from '@/modules/race-days';
import {
  BallotWinnerClaimBanner,
  RaceDayBallotPanel,
  type BallotStandOption,
} from '@/ui/ballot';
import type { StandSummary } from '@/ui/seats/types';
import type { RaceDayStandsProps } from './race-day-stands';

export type BallotViewMode =
  | { kind: 'none' }
  | { kind: 'pre_draw' }
  | { kind: 'claim_other' }
  | { kind: 'claim_winner'; standCode: StandSummary['code']; entryId: number; maxQty: number; claimExpiresAt: Date }
  | { kind: 'completed_with_proof'; lotteryId: number };

export function resolveBallotViewMode(
  ballot: PublicLotterySummary | null | undefined,
  now: Date,
): BallotViewMode {
  if (!ballot) return { kind: 'none' };
  if (ballot.status === 'scheduled' || ballot.status === 'open') {
    return { kind: 'pre_draw' };
  }
  if (
    ballot.status === 'claim_window' &&
    ballot.claimEndsAt !== null &&
    ballot.claimEndsAt.getTime() > now.getTime()
  ) {
    const entry = ballot.viewerEntry;
    if (
      entry &&
      entry.status === 'won' &&
      entry.claimExpiresAt !== null &&
      entry.claimExpiresAt.getTime() > now.getTime()
    ) {
      return {
        kind: 'claim_winner',
        standCode: entry.standCode,
        entryId: entry.id,
        maxQty: entry.quantity,
        claimExpiresAt: entry.claimExpiresAt,
      };
    }
    return { kind: 'claim_other' };
  }
  if (ballot.hasProof) {
    return { kind: 'completed_with_proof', lotteryId: ballot.id };
  }
  return { kind: 'none' };
}

/** What the main button of the page leads to while a ballot stands in for the seat map. */
export function resolveBallotHeroCta(
  ballot: PublicLotterySummary | null | undefined,
  now: Date,
): 'enter' | 'view' | undefined {
  const { kind } = resolveBallotViewMode(ballot, now);
  if (kind !== 'pre_draw' && kind !== 'claim_other') return undefined;
  return ballot?.status === 'open' && ballot.viewerEntry?.status !== 'submitted' ? 'enter' : 'view';
}

export function buildBallotStandOptions(
  day: RaceDayDetail,
  standsMeta: readonly StandSummary[],
): BallotStandOption[] {
  const nameByCode = new Map(standsMeta.map((s) => [s.code, s.name]));
  return day.stands.map((s) => ({
    standId: s.standId,
    label: nameByCode.get(s.code) ?? s.code,
    priceMinor: s.priceMinor,
    currency: s.currency,
    capacity: s.capacity,
  }));
}

type HoldSeats = NonNullable<RaceDayStandsProps['onHoldSeats']>;
type HoldGeneral = NonNullable<RaceDayStandsProps['onHoldGeneral']>;

export function resolveBallotStageOverrides(input: {
  mode: BallotViewMode;
  standsMeta: readonly StandSummary[];
  resolvedInitialStand: StandSummary['code'];
  activeStandMeta: StandSummary | undefined;
  maxTickets: number;
  canBuyNow: boolean;
  onHoldSeats: HoldSeats;
  onHoldGeneral: HoldGeneral;
  onHoldSeatsForm: (formData: FormData) => Promise<void>;
  onHoldGeneralForm: (formData: FormData) => Promise<void>;
  onHoldBallotSeats: NonNullable<RaceDayStandsProps['onHoldBallotSeats']>;
  onHoldBallotGeneral: NonNullable<RaceDayStandsProps['onHoldBallotGeneral']>;
  onHoldBallotSeatsForm: (formData: FormData) => Promise<void>;
  onHoldBallotGeneralForm: (formData: FormData) => Promise<void>;
}) {
  const { mode } = input;
  const isWinnerClaim = mode.kind === 'claim_winner';
  const stands = isWinnerClaim
    ? input.standsMeta.filter((s) => s.code === mode.standCode)
    : input.standsMeta;
  const initialStand = isWinnerClaim ? mode.standCode : input.resolvedInitialStand;
  const activeStand = stands.find((s) => s.code === initialStand) ?? input.activeStandMeta;
  return {
    isBallotReplacingMap: mode.kind === 'pre_draw' || mode.kind === 'claim_other',
    isWinnerClaim,
    stands,
    initialStand,
    activeStand,
    maxTickets: isWinnerClaim ? Math.min(input.maxTickets, mode.maxQty) : input.maxTickets,
    canBook: isWinnerClaim ? true : input.canBuyNow,
    // Only a bound server action can cross to the browser; a closure made here cannot.
    holdSeats: isWinnerClaim ? input.onHoldBallotSeats.bind(null, mode.entryId) : input.onHoldSeats,
    holdGeneral: isWinnerClaim ? input.onHoldBallotGeneral.bind(null, mode.entryId) : input.onHoldGeneral,
    holdSeatsForm: isWinnerClaim ? input.onHoldBallotSeatsForm : input.onHoldSeatsForm,
    holdGeneralForm: isWinnerClaim ? input.onHoldBallotGeneralForm : input.onHoldGeneralForm,
  };
}

export function RaceDayBallotBlock({
  mode,
  ballot,
  slug,
  locale,
  standOptions,
  maxTickets,
  viewerState,
  viewerIsDemo,
  wonStandName,
  venueTimezone,
  now,
}: {
  mode: BallotViewMode;
  ballot: PublicLotterySummary | null | undefined;
  slug: string;
  locale: Locale;
  standOptions: readonly BallotStandOption[];
  maxTickets: number;
  viewerState: 'guest' | 'unverified' | 'verified';
  viewerIsDemo: boolean;
  wonStandName?: string;
  venueTimezone?: string;
  now: Date;
}) {
  const tPage = useTranslations('ballot.page');
  const tRaceDay = useTranslations('ballot.raceDay');

  if (ballot && (mode.kind === 'pre_draw' || mode.kind === 'claim_other')) {
    return (
      <RaceDayBallotPanel
        ballot={ballot}
        slug={slug}
        locale={locale}
        stands={standOptions}
        maxTickets={maxTickets}
        viewerState={viewerState}
        viewerIsDemo={viewerIsDemo}
        venueTimezone={venueTimezone}
      />
    );
  }

  if (mode.kind === 'claim_winner') {
    return (
      <BallotWinnerClaimBanner
        standName={wonStandName ?? mode.standCode}
        quantity={mode.maxQty}
        claimExpiresAt={mode.claimExpiresAt}
        now={now}
        locale={locale}
        venueTimezone={venueTimezone}
      />
    );
  }

  if (mode.kind === 'completed_with_proof') {
    return (
      <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-base text-muted">
        <span>{tRaceDay('completedProofNote')}</span>
        <Link
          href={`/ballot/${mode.lotteryId}/proof`}
          className="inline-flex min-h-[44px] items-center font-medium text-ink underline hover:text-turf"
        >
          {tPage('viewProof')}
        </Link>
      </p>
    );
  }

  return null;
}
