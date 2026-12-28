'use client';

import { memo } from 'react';
import { RUNNER_COLORS, type RaceCountry } from '@/race-sim';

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
  const rankByRunner = Array.from({ length: count }, (_, i) => i);
  for (let rank = 0; rank < order.length; rank += 1) {
    const idx = order[rank];
    if (idx !== undefined && idx >= 0 && idx < count) {
      rankByRunner[idx] = rank;
    }
  }

  const slotPct = 100 / count;

  return (
    <div
      aria-hidden="true"
      className="relative h-[36px] w-full max-w-[288px] shrink-0 [contain:layout_style]"
    >
      {Array.from({ length: count }, (_, idx) => {
        const rank = rankByRunner[idx] ?? idx;
        const gate = gates[idx] ?? idx;
        const pair =
          country === 'JP'
            ? (RUNNER_COLORS.JP[gate % RUNNER_COLORS.JP.length] ?? ['#FFFFFF', '#0D3323'])
            : (RUNNER_COLORS.US[idx % RUNNER_COLORS.US.length] ?? ['#1B3FD6', '#FFFFFF']);

        return (
          <i
            key={idx}
            style={{
              backgroundColor: pair[0],
              color: pair[1],
              left: `${rank * slotPct}%`,
              width: `calc(${slotPct}% - 4px)`,
            }}
            className="absolute top-0 grid h-[34px] place-items-center rounded-[4px] border border-ink text-[16px] leading-none font-semibold not-italic tabular-nums motion-safe:transition-[left] motion-safe:duration-[var(--motion-base)] motion-safe:ease-[var(--ease-rail)]"
          >
            {idx + 1}
          </i>
        );
      })}
    </div>
  );
});
