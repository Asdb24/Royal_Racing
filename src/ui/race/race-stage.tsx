'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import { ProperName } from '@/ui/proper-name';
import { TentativeTag } from '@/ui/tentative-tag';
import type { StageDayView, StageRunnerView } from '@/ui/home/home-types';
import { CourseTrackSvg } from './course-track-svg';
import { RankBoard } from './rank-board';
import { FeaturedRaceSwitcher, StageStandsGrid } from './stage-parts';
import type { RaceHudSnapshot } from './race-canvas';

const RaceCanvasLazy = dynamic(
  () => import('./race-canvas').then((mod) => mod.RaceCanvas),
  { ssr: false },
);

const DEFAULT_SEED_BY_COUNTRY = { US: 20270501, JP: 20270530 } as const;

export interface RaceStageProps {
  days: readonly StageDayView[];
  runnersByCountry: Record<'US' | 'JP', readonly StageRunnerView[]>;
  initialMotionOff?: boolean;
}

export function RaceStage({ days, runnersByCountry, initialMotionOff = false }: RaceStageProps) {
  const t = useTranslations('home');
  const stageRef = useRef<HTMLElement | null>(null);
  const lensRef = useRef<HTMLDivElement | null>(null);
  const camRef = useRef<HTMLDivElement | null>(null);
  const introPlayedRef = useRef(false);

  const [activeIndex, setActiveIndex] = useState(0);
  const [userPlaying, setUserPlaying] = useState(!initialMotionOff);
  const [announcedKey, setAnnouncedKey] = useState<string | null>(null);
  const [announcedText, setAnnouncedText] = useState('');
  const [hud, setHud] = useState<RaceHudSnapshot>({
    leadDistance: 0, order: [], gates: [], phase: 'gate', winnerIndex: null,
  });

  const activeDay = days[activeIndex] ?? days[0];
  const activeCountry = activeDay?.country;
  const runners = useMemo(
    () => (activeCountry ? runnersByCountry[activeCountry].slice(0, 8) : []),
    [activeCountry, runnersByCountry],
  );
  const raceKey = activeDay ? `${activeDay.raceSlug}-${activeIndex}` : 'empty';

  const handleHudUpdate = useCallback(
    (snapshot: RaceHudSnapshot) => {
      setHud(snapshot);
      if (snapshot.winnerIndex !== null && announcedKey !== raceKey) {
        const winner = runners[snapshot.winnerIndex];
        if (winner) {
          setAnnouncedKey(raceKey);
          setAnnouncedText(t('winnerAnnouncement', { number: winner.number, name: winner.displayName }));
        }
      }
    },
    [runners, announcedKey, raceKey, t],
  );
  const handleReducedPause = useCallback(() => setUserPlaying(false), []);
  const handleSelectDay = useCallback((idx: number) => {
    setActiveIndex(idx);
    setAnnouncedKey(null);
    setAnnouncedText('');
    setHud({ leadDistance: 0, order: [], gates: [], phase: 'gate', winnerIndex: null });
  }, []);

  if (!activeDay) {
    return (
      <section className="py-12">
        <h1 tabIndex={-1} className="text-[clamp(2.2rem,4.5vw,3.5rem)] font-semibold text-ink">
          {t('heroTitle')}
        </h1>
        <p className="rr-prose mt-3 mb-6 text-muted">{t('heroSubtitle')}</p>
        <Link href="/season" className={buttonClasses('primary')}>
          {t('seeAllRaces')}
        </Link>
      </section>
    );
  }

  const runnerCount = runners.length;
  const leadRunner = hud.phase !== 'gate' && hud.order.length > 0 ? runners[hud.order[0] ?? 0] : null;
  const sceneDescription = t('sceneDescription', {
    surface: activeDay.surface === 'turf' ? t('surfaceTurf') : t('surfaceDirt'),
    venue: activeDay.displayVenueName,
    direction: activeDay.direction === 'right' ? t('directionRight') : t('directionLeft'),
    count: runnerCount,
    horses: runners.map((r) => `#${r.number} ${r.displayName}`).join(', '),
  });
  const baseSeed = DEFAULT_SEED_BY_COUNTRY[activeDay.country] + activeIndex * 97;

  return (
    <section
      ref={stageRef}
      data-testid="race-stage"
      data-lead-distance={String(hud.leadDistance)}
      data-direction={activeDay.direction}
      data-surface={activeDay.surface}
      data-country={activeDay.country}
      data-phase={hud.phase}
      data-paused={String(!userPlaying)}
      aria-labelledby="hero-race-heading"
      className="mt-5 min-[900px]:mt-6"
    >
      <FeaturedRaceSwitcher days={days} activeIndex={activeIndex} label={t('selectFeaturedRace')} onSelect={handleSelectDay} />

      <div className="relative flex flex-col-reverse gap-5 min-[900px]:mx-auto min-[900px]:block min-[900px]:max-w-[1040px]">
        <div ref={lensRef} className="-mx-[18px] h-[250px] overflow-hidden min-[900px]:mx-0 min-[900px]:h-auto">
          <div ref={camRef} className="relative aspect-[1016/488] w-[880px] max-w-none origin-top-left min-[900px]:w-full">
            <CourseTrackSvg surface={activeDay.surface} direction={activeDay.direction} />
            {runnerCount >= 2 ? (
              <RaceCanvasLazy
                raceKey={raceKey}
                baseSeed={baseSeed}
                surface={activeDay.surface}
                country={activeDay.country}
                direction={activeDay.direction}
                runners={runners}
                userPlaying={userPlaying}
                introPlayedRef={introPlayedRef}
                onReducedPause={handleReducedPause}
                onHudUpdate={handleHudUpdate}
                stageRef={stageRef}
                lensRef={lensRef}
                camRef={camRef}
              />
            ) : null}
          </div>
        </div>

        <div className="flex flex-col items-start text-left min-[900px]:absolute min-[900px]:inset-x-[24%] min-[900px]:top-[24%] min-[900px]:bottom-[29%] min-[900px]:z-10 min-[900px]:items-center min-[900px]:justify-center min-[900px]:text-center">
          <h1 id="hero-race-heading" tabIndex={-1} className="text-[clamp(1.75rem,3vw,2.65rem)] leading-[1.1] font-semibold text-ink">
            <ProperName nameEn={activeDay.raceNameEn} nameJa={activeDay.raceNameJa} layout="stacked" />
          </h1>
          <p className="mt-2 mb-4 max-w-[42ch] text-[1rem] leading-[1.4] text-ink">
            <span>{activeDay.dateText}</span>
            <span> · </span>
            <span lang={activeDay.venuePrimaryLang}>{activeDay.displayVenueName}</span>
            {activeDay.isTentative ? (
              <span className="ml-2 inline-block align-middle">
                <TentativeTag kind="date" />
              </span>
            ) : null}
          </p>
          <Link href={`/race-days/${activeDay.raceDaySlug}`} transitionTypes={['nav-forward']} className={`${buttonClasses('primary')} w-full min-[900px]:w-auto`}>
            {t('chooseSeats')}
          </Link>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 text-muted">
        <div className="mr-auto max-w-[58ch]">
          <p className="text-sm">{t('simulationNote')} {t('demoNote')}</p>
          <p className="mt-1 text-sm font-medium text-ink">
            {leadRunner ? t('leadingNow', { number: leadRunner.number, name: leadRunner.displayName }) : t('readyAtGate')}
          </p>
        </div>
        {runnerCount >= 2 ? (
          <RankBoard
            order={hud.order.length > 0 ? hud.order : Array.from({ length: runnerCount }, (_, i) => i)}
            gates={hud.gates.length > 0 ? hud.gates : Array.from({ length: runnerCount }, (_, i) => i)}
            country={activeDay.country}
            runnerCount={runnerCount}
          />
        ) : null}
        <button
          type="button"
          onClick={() => setUserPlaying((prev) => !prev)}
          className={`${buttonClasses('quiet')} min-h-[44px] min-w-[44px] px-5`}
        >
          {userPlaying ? t('pauseRace') : t('watchRace')}
        </button>
      </div>

      <p className="sr-only">{sceneDescription}</p>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcedText}
      </p>

      <StageStandsGrid stands={activeDay.stands} label={t('standsHeading')} />
    </section>
  );
}
