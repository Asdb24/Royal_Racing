'use client';

import { useEffect, useMemo, useRef } from 'react';
import type { RaceCountry, RaceSurface } from '@/race-sim';
import { createDrawWorkspace, type DrawRunnerVisual } from '@/race-sim/draw';
import type { StageRunnerView } from '@/ui/home/home-types';
import { startRaceLoop, type RaceHudSnapshot, type RaceLoopHandle } from './race-loop';

export type { RaceHudSnapshot };

export interface RaceCanvasProps {
  raceKey: string;
  baseSeed: number;
  surface: RaceSurface;
  country: RaceCountry;
  direction: 'left' | 'right';
  runners: readonly StageRunnerView[];
  userPlaying: boolean;
  introPlayedRef: React.RefObject<boolean>;
  winnerFocusedRef: React.RefObject<boolean>;
  onReducedPause: () => void;
  onHudUpdate: (snapshot: RaceHudSnapshot) => void;
  stageRef: React.RefObject<HTMLElement | null>;
  lensRef: React.RefObject<HTMLDivElement | null>;
  camRef: React.RefObject<HTMLDivElement | null>;
}

export function RaceCanvas(props: RaceCanvasProps) {
  const {
    raceKey,
    baseSeed,
    surface,
    country,
    direction,
    runners,
    userPlaying,
    introPlayedRef,
    winnerFocusedRef,
    onReducedPause,
    onHudUpdate,
    stageRef,
    lensRef,
    camRef,
  } = props;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wsRef = useRef<ReturnType<typeof createDrawWorkspace> | null>(null);
  const loopRef = useRef<RaceLoopHandle | null>(null);
  const playingRef = useRef(userPlaying);
  const hudRef = useRef(onHudUpdate);
  const pauseRef = useRef(onReducedPause);

  const visualRunners = useMemo<DrawRunnerVisual[]>(
    () =>
      runners.slice(0, 8).map((r) => ({
        coat: r.coat,
        silkPattern: r.silkPattern,
        silkColorA: r.silkColorA,
        silkColorB: r.silkColorB,
        number: r.number,
      })),
    [runners],
  );
  const drawPropsRef = useRef({
    surface,
    country,
    mirrored: direction === 'right',
    runners: visualRunners,
  });

  useEffect(() => {
    playingRef.current = userPlaying;
    if (userPlaying) loopRef.current?.wake();
  }, [userPlaying]);

  useEffect(() => {
    hudRef.current = onHudUpdate;
    pauseRef.current = onReducedPause;
    drawPropsRef.current = {
      surface,
      country,
      mirrored: direction === 'right',
      runners: visualRunners,
    };
  }, [surface, country, direction, visualRunners, onHudUpdate, onReducedPause]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || runners.length < 2) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const shouldPlayIntro =
      !introPlayedRef.current && document.documentElement.dataset.trackDraw === '1';

    const workspace = (wsRef.current ??= createDrawWorkspace(8));
    const handle = startRaceLoop({
      canvas,
      ctx,
      workspace,
      stageEl: stageRef.current,
      lensEl: lensRef.current,
      camEl: camRef.current,
      baseSeed,
      runnerCount: Math.min(8, runners.length),
      playIntro: shouldPlayIntro,
      isPlaying: () => playingRef.current,
      isRestartHeld: () => winnerFocusedRef.current,
      getDrawProps: () => drawPropsRef.current,
      onReducedPause: () => pauseRef.current(),
      onHudUpdate: (snapshot) => hudRef.current(snapshot),
      onIntroConsumed: () => {
        introPlayedRef.current = true;
      },
    });
    loopRef.current = handle;

    return () => {
      handle.dispose();
      loopRef.current = null;
    };
  }, [raceKey, baseSeed, runners.length, introPlayedRef, winnerFocusedRef, stageRef, lensRef, camRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 block h-full w-full [contain:strict]"
    />
  );
}
