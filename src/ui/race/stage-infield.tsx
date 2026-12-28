'use client';

import { memo } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { ProperName } from '@/ui/proper-name';
import { TentativeTag } from '@/ui/tentative-tag';
import type { StageDayView, StageRunnerView } from '@/ui/home/home-types';
import { RankBoard } from './rank-board';
import { WinnerBanner } from './winner-banner';

export function EmptyRaceStage() {
  const t = useTranslations('home');
  return (
    <section className="py-12">
      <h1 tabIndex={-1} className="text-[clamp(1.5rem,2.4vw,2rem)] font-semibold text-ink">
        {t('sitePurpose')}
      </h1>
      <p className="rr-prose mt-3 mb-6 text-muted">{t('heroSubtitle')}</p>
      <Link href="/season" className={buttonClasses('primary')}>
        {t('seeAllRaces')}
      </Link>
    </section>
  );
}

export const StageInfield = memo(function StageInfield({
  activeDay,
  ctaLabel,
  winnerRunner,
  leadRunner,
  isPhotoFinish,
  onWinnerFocusChange,
}: {
  activeDay: StageDayView;
  ctaLabel: string;
  winnerRunner: StageRunnerView | null;
  leadRunner: StageRunnerView | null;
  isPhotoFinish: boolean;
  onWinnerFocusChange: (focused: boolean) => void;
}) {
  return (
    <div className="flex flex-col items-start text-left min-[900px]:absolute min-[900px]:inset-x-[17%] min-[900px]:top-[16%] min-[900px]:bottom-[19%] min-[900px]:z-10 min-[900px]:items-center min-[900px]:justify-center min-[900px]:text-center">
      <h2 id="hero-race-heading" className="text-[clamp(1.55rem,2.6vw,2.35rem)] leading-[1.1] font-semibold text-ink">
        <ProperName
          nameEn={activeDay.raceNameEn}
          nameJa={activeDay.raceNameJa}
          layout="stacked"
          className="[&>span:nth-child(2)]:!text-[max(16px,0.9rem)]"
        />
      </h2>
      <p className="mt-1 mb-2.5 max-w-[46ch] text-[1rem] leading-[1.35] text-ink">
        <span>{activeDay.dateText}</span>
        <span className="inline-block">
          <span> · </span>
          <span lang={activeDay.venuePrimaryLang}>{activeDay.displayVenueName}</span>
        </span>
        {activeDay.isTentative ? (
          <span className="ml-2 inline-block align-middle">
            <TentativeTag kind="date" className="!text-[max(16px,0.9rem)]" />
          </span>
        ) : null}
      </p>
      <Link
        href={`/race-days/${activeDay.raceDaySlug}`}
        transitionTypes={['nav-forward']}
        className={`${buttonClasses('primary')} w-full min-[900px]:w-auto`}
      >
        {ctaLabel}
      </Link>
      <WinnerBanner
        winner={winnerRunner}
        leadRunner={leadRunner}
        isPhotoFinish={isPhotoFinish}
        onFocusChange={onWinnerFocusChange}
      />
    </div>
  );
});

export const StageControlsBar = memo(function StageControlsBar({
  noteText,
  runnerCount,
  order,
  gates,
  country,
  userPlaying,
  onTogglePlay,
}: {
  noteText: string;
  runnerCount: number;
  order: readonly number[];
  gates: readonly number[];
  country: 'US' | 'JP';
  userPlaying: boolean;
  onTogglePlay: () => void;
}) {
  const t = useTranslations('home');
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-muted">
      <p className="mr-auto max-w-[38ch] text-[max(16px,0.9rem)] leading-[1.35]">{noteText}</p>
      {runnerCount >= 2 ? (
        <RankBoard
          order={order.length > 0 ? order : Array.from({ length: runnerCount }, (_, i) => i)}
          gates={gates.length > 0 ? gates : Array.from({ length: runnerCount }, (_, i) => i)}
          country={country}
          runnerCount={runnerCount}
        />
      ) : null}
      <button
        type="button"
        onClick={onTogglePlay}
        className={`${buttonClasses('quiet')} min-h-[44px] min-w-[44px] shrink-0 px-4 text-base whitespace-nowrap`}
      >
        {userPlaying ? t('pauseRace') : t('watchRace')}
      </button>
    </div>
  );
});
