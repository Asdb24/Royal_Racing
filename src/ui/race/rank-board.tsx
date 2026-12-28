'use client';

import { memo } from 'react';
import { RUNNER_COLORS, type RaceCountry } from '@/race-sim';

const AAA_TILE_OVERRIDE: Record<string, string> = {
  '#D7263D': '#9E1B1E',
  '#0C7A4D': '#14553A',
};

export function resolveRankTileColors(
  pair: readonly [string, string],
): readonly [string, string] {
  const [fill, ink] = pair;
  const normalizedFill = fill.toUpperCase();
  const normalizedInk = ink.toUpperCase();
  if (normalizedInk === '#FFF' || normalizedInk === '#FFFFFF') {
    const mapped = AAA_TILE_OVERRIDE[normalizedFill];
    if (mapped) return [mapped, '#FFFFFF'];
  }
  return pair;
}

export const RankBoard = memo(function RankBoard({
  order,
  gates,
  country,
  runnerCount = 8,
}: {
  order: readonly number[];
  gates: readonly number[];
  country: RaceCountry;
  runnerCount?: number;
}) {
  const count = Math.max(1, Math.min(8, runnerCount));
  const seen = new Set<number>();
  const orderedIndices: number[] = [];
  for (const idx of order) {
    if (idx !== undefined && idx >= 0 && idx < count && !seen.has(idx)) {
      seen.add(idx);
      orderedIndices.push(idx);
    }
  }
  for (let i = 0; i < count; i += 1) {
    if (!seen.has(i)) orderedIndices.push(i);
  }

  return (
    <div
      aria-hidden="true"
      className="grid h-[36px] w-full max-w-[288px] shrink-0 grid-cols-8 gap-1 [contain:layout_style]"
    >
      {orderedIndices.map((idx) => {
        const gate = gates[idx] ?? idx;
        const rawPair =
          country === 'JP'
            ? (RUNNER_COLORS.JP[gate % RUNNER_COLORS.JP.length] ?? ['#FFFFFF', '#0D3323'])
            : (RUNNER_COLORS.US[idx % RUNNER_COLORS.US.length] ?? ['#1B3FD6', '#FFFFFF']);
        const pair = resolveRankTileColors(rawPair);

        return (
          <i
            key={idx}
            style={{
              backgroundColor: pair[0],
              color: pair[1],
            }}
            className="grid h-[34px] w-full place-items-center rounded-[4px] border border-ink text-[16px] leading-none font-semibold not-italic tabular-nums"
          >
            {idx + 1}
          </i>
        );
      })}
    </div>
  );
});
