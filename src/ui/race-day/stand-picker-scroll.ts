'use client';

import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { StandCode } from '@/ui/course';

function pickMostVisibleStand(ratios: ReadonlyMap<StandCode, number>): StandCode | null {
  let bestCode: StandCode | null = null;
  let bestRatio = 0;
  for (const [code, ratio] of ratios) {
    if (ratio > bestRatio) {
      bestRatio = ratio;
      bestCode = code;
    }
  }
  return bestCode;
}

function applyScrollHighlight(
  stage: HTMLDivElement,
  bestCode: StandCode | null,
  hovered: StandCode | null,
  selected: StandCode | null,
): void {
  if (hovered) return;
  if (bestCode) {
    stage.dataset.scrollStand = bestCode;
    stage.dataset.highlightStand = bestCode;
    return;
  }
  delete stage.dataset.scrollStand;
  if (selected) stage.dataset.highlightStand = selected;
  else delete stage.dataset.highlightStand;
}

function observeStandItems(
  stage: HTMLDivElement,
  hoveredRef: RefObject<StandCode | null>,
  selectedRef: RefObject<StandCode | null>,
  scrollStandRef: MutableRefObject<StandCode | null>,
): (() => void) | undefined {
  const items = [...stage.querySelectorAll<HTMLLIElement>('li[data-stand-item]')];
  if (items.length === 0) return undefined;

  const ratios = new Map<StandCode, number>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const code = (entry.target as HTMLElement).dataset.standItem as StandCode | undefined;
        if (!code) continue;
        if (entry.isIntersecting) ratios.set(code, entry.intersectionRatio);
        else ratios.delete(code);
      }
      const bestCode = pickMostVisibleStand(ratios);
      scrollStandRef.current = bestCode;
      applyScrollHighlight(stage, bestCode, hoveredRef.current, selectedRef.current);
    },
    { rootMargin: '-28% 0px -32% 0px', threshold: [0, 0.25, 0.5, 0.75, 1] },
  );
  for (const li of items) io.observe(li);
  return () => io.disconnect();
}

export function useStandScrollSync(
  stageRef: RefObject<HTMLDivElement | null>,
  hovered: StandCode | null,
  selectedStand: StandCode | null,
  reduced: boolean,
  standCount: number,
  scrollStandRef: MutableRefObject<StandCode | null>,
): void {
  const hoveredRef = useRef<StandCode | null>(hovered);
  const selectedRef = useRef<StandCode | null>(selectedStand);

  useEffect(() => {
    hoveredRef.current = hovered;
    selectedRef.current = selectedStand;
    const stage = stageRef.current;
    if (!stage) return;
    if (hovered) stage.dataset.highlightStand = hovered;
    else if (selectedStand) stage.dataset.highlightStand = selectedStand;
    else if (scrollStandRef.current && !reduced) stage.dataset.highlightStand = scrollStandRef.current;
    else delete stage.dataset.highlightStand;
  }, [stageRef, hovered, selectedStand, reduced, scrollStandRef]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || reduced) {
      scrollStandRef.current = null;
      if (stage) delete stage.dataset.scrollStand;
      return;
    }
    return observeStandItems(stage, hoveredRef, selectedRef, scrollStandRef);
  }, [stageRef, reduced, standCount, scrollStandRef]);
}
