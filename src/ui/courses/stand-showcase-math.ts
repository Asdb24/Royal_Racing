export interface StandShowcaseInput {
  scrollY: number;
  viewportHeight: number;
  sectionTop: number;
  sectionHeight: number;
  standCount: number;
}

const ENTRY_VIEWPORT_RATIO = 0.72;
const EXIT_VIEWPORT_RATIO = 0.25;
const MIN_TRAVEL_PX = 120;

export function computeStandShowcaseStep({
  scrollY,
  viewportHeight,
  sectionTop,
  sectionHeight,
  standCount,
}: StandShowcaseInput): number {
  if (standCount <= 0) return -1;
  if (!Number.isFinite(scrollY) || !Number.isFinite(sectionTop)) return -1;

  const startY = Math.max(0, sectionTop - viewportHeight * ENTRY_VIEWPORT_RATIO);
  const endY = Math.max(startY + MIN_TRAVEL_PX, sectionTop + sectionHeight - viewportHeight * EXIT_VIEWPORT_RATIO);

  if (scrollY < startY) return -1;
  const progress = Math.min(1, Math.max(0, (scrollY - startY) / (endY - startY)));
  return Math.min(standCount - 1, Math.floor(progress * standCount));
}
