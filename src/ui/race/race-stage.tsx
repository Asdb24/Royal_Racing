'use client';

import { memo, useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import type { StageDayView, StageRunnerView } from '@/ui/home/home-types';
import { resolveSaleCopyKeys } from '@/ui/home/sale-copy';
import { CourseTrackSvg } from './course-track-svg';
import { FeaturedRaceSwitcher, StageStandsGrid } from './stage-parts';
import { EmptyRaceStage, StageControlsBar, StageInfield } from './stage-infield';
import type { RaceHudSnapshot } from './race-canvas';

const RaceCanvasLazy = memo(dynamic(
  () => import('./race-canvas').then((mod) => mod.RaceCanvas),
  { ssr: false },
));

const DEFAULT_SEED_BY_COUNTRY = { US: 20270501, JP: 20270530 } as const;

const INITIAL_HUD: RaceHudSnapshot = {
  leadDistance: 0,
  order: [],
  gates: [],
  phase: 'gate',
  winnerIndex: null,
  isPhotoFinish: false,
  finishMargin: null,
  photoFreezing: false,
};

function formatSceneDescription(
  activeDay: StageDayView | undefined,
  runners: readonly StageRunnerView[],
  t: ReturnType<typeof useTranslations<'home'>>,
): string {
  if (!activeDay) return '';
  return t('sceneDescription', {
    surface: activeDay.surface === 'turf' ? t('surfaceTurf') : t('surfaceDirt'),
    venue: activeDay.displayVenueName,
    direction: activeDay.direction === 'right' ? t('directionRight') : t('directionLeft'),
    count: runners.length,
    horses: runners.map((r) => `#${r.number} ${r.displayName}`).join(', '),
  });
}

export interface RaceStageProps {
  days: readonly StageDayView[];
  runnersByCountry: Record<'US' | 'JP', readonly StageRunnerView[]>;
  initialMotionOff?: boolean;
  canSell?: boolean;
}

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false,
  );
}

export function RaceStage({
  days,
  runnersByCountry,
  initialMotionOff = false,
  canSell = false,
}: RaceStageProps) {
  const t = useTranslations('home');
  const stageRef = useRef<HTMLElement | null>(null);
  const lensRef = useRef<HTMLDivElement | null>(null);
  const camRef = useRef<HTMLDivElement | null>(null);
  const introPlayedRef = useRef(false);
  const winnerFocusedRef = useRef(false);

  const systemReduced = usePrefersReducedMotion();
  const [activeIndex, setActiveIndex] = useState(0);
  const [manualPlaying, setManualPlaying] = useState<boolean | null>(null);
  const userPlaying = manualPlaying ?? (!initialMotionOff && !systemReduced);
  const [announcedKey, setAnnouncedKey] = useState<string | null>(null);
  const [announcedText, setAnnouncedText] = useState('');
  const [hud, setHud] = useState<RaceHudSnapshot>(INITIAL_HUD);

  const activeDay = days[activeIndex] ?? days[0];
  const saleCopy = resolveSaleCopyKeys(activeDay?.canSell ?? canSell);
  const activeCountry = activeDay?.country;
  const runners = useMemo(
    () => (activeCountry ? runnersByCountry[activeCountry].slice(0, 8) : []),
    [activeCountry, runnersByCountry],
  );
  const raceKey = activeDay ? `${activeDay.raceSlug}-${activeIndex}` : 'empty';
  const runnerCount = runners.length;
  const sceneDescription = useMemo(
    () => formatSceneDescription(activeDay, runners, t),
    [activeDay, runners, t],
  );

  const handleHudUpdate = useCallback(
    (snapshot: RaceHudSnapshot) => {
      setHud(snapshot);
      if (snapshot.winnerIndex !== null && announcedKey !== raceKey) {
        const winner = runners[snapshot.winnerIndex];
        if (winner) {
          setAnnouncedKey(raceKey);
          setAnnouncedText(
            t(snapshot.isPhotoFinish ? 'photoFinishAnnouncement' : 'winnerAnnouncement', {
              number: winner.number,
              name: winner.displayName,
            }),
          );
        }
      }
    },
    [runners, announcedKey, raceKey, t],
  );
  const handleReducedPause = useCallback(() => {
    setManualPlaying(false);
  }, []);
  const handleTogglePlay = useCallback(() => {
    setManualPlaying((prev) => !(prev ?? (!initialMotionOff && !systemReduced)));
  }, [initialMotionOff, systemReduced]);
  const handleWinnerFocusChange = useCallback((focused: boolean) => {
    winnerFocusedRef.current = focused;
  }, []);
  const handleSelectDay = useCallback((idx: number) => {
    setActiveIndex(idx);
    setAnnouncedKey(null);
    setAnnouncedText('');
    setHud(INITIAL_HUD);
  }, []);

  if (!activeDay) return <EmptyRaceStage />;

  const winnerRunner = hud.winnerIndex !== null ? runners[hud.winnerIndex] ?? null : null;
  const leadRunner = hud.phase !== 'gate' && hud.order.length > 0 ? runners[hud.order[0] ?? 0] ?? null : null;
  const baseSeed = DEFAULT_SEED_BY_COUNTRY[activeDay.country] + activeIndex * 97;
  const noteText = `${t('simulationNote')}${saleCopy.showSalesNotOpen ? ` ${t('salesNotOpenNote')}` : ''}`;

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
      data-photo-finish={String(hud.isPhotoFinish)}
      data-photo-freezing={String(hud.photoFreezing)}
      aria-labelledby="home-site-heading"
      className="mt-2.5 min-[900px]:mt-3"
    >
      <h1 id="home-site-heading" tabIndex={-1} className="mb-2 border-b border-rule pb-1.5 text-[1.125rem] leading-[1.3] font-semibold tracking-[-0.01em] text-ink min-[900px]:mb-2.5 min-[900px]:pb-2 min-[900px]:text-[1.3rem]">
        {t('sitePurpose')}
      </h1>
      <FeaturedRaceSwitcher days={days} activeIndex={activeIndex} label={t('selectFeaturedRace')} onSelect={handleSelectDay} />
      <div className="min-[900px]:mx-auto min-[900px]:max-w-[880px]">
        <div className="rr-race-hero">
          <div className="rr-race-hero-inner relative flex flex-col gap-3">
          <StageInfield
            activeDay={activeDay}
            ctaLabel={t(saleCopy.ctaKey)}
            winnerRunner={winnerRunner}
            leadRunner={leadRunner}
            isPhotoFinish={hud.isPhotoFinish}
            onWinnerFocusChange={handleWinnerFocusChange}
          />
          <div
            ref={lensRef}
            data-testid="race-track-lens"
            className="-mx-[18px] h-[220px] overflow-hidden min-[900px]:mx-0 min-[900px]:h-auto print:mx-0 print:h-auto print:overflow-visible"
          >
            <div ref={camRef} className="relative aspect-[1016/488] w-[880px] max-w-none origin-top-left min-[900px]:w-full print:w-full print:max-w-full print:transform-none">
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
                  winnerFocusedRef={winnerFocusedRef}
                  onReducedPause={handleReducedPause}
                  onHudUpdate={handleHudUpdate}
                  stageRef={stageRef}
                  lensRef={lensRef}
                  camRef={camRef}
                />
              ) : null}
            </div>
          </div>
        </div>
        </div>
        <StageStandsGrid stands={activeDay.stands} direction={activeDay.direction} label={t('standsHeading')} />
        <StageControlsBar
          noteText={noteText}
          runnerCount={runnerCount}
          order={hud.order}
          gates={hud.gates}
          country={activeDay.country}
          userPlaying={userPlaying}
          onTogglePlay={handleTogglePlay}
        />
      </div>
      <p className="sr-only">{sceneDescription}</p>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcedText}
      </p>
    </section>
  );
}
