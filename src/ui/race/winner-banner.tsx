'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Silk } from '@/ui/silk';
import type { StageRunnerView } from '@/ui/home/home-types';

export interface WinnerBannerProps {
  winner: StageRunnerView | null;
  leadRunner: StageRunnerView | null;
  isPhotoFinish: boolean;
  onFocusChange?: (focused: boolean) => void;
}

export function WinnerBanner({ winner, leadRunner, isPhotoFinish, onFocusChange }: WinnerBannerProps) {
  const t = useTranslations('home');

  if (winner) {
    return (
      <div
        data-testid="winner-banner"
        onFocus={() => onFocusChange?.(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) onFocusChange?.(false);
        }}
        className="mt-2 flex min-h-[88px] flex-wrap content-center items-center justify-start gap-x-2 gap-y-1 text-[max(16px,0.94rem)] leading-[1.35] text-ink min-[900px]:min-h-[48px] min-[900px]:justify-center"
      >
        {isPhotoFinish ? (
          <>
            <span className="font-semibold text-finish">{t('photoFinish')}</span>
            <span aria-hidden="true" className="text-muted">·</span>
          </>
        ) : null}
        <Silk
          pattern={winner.silkPattern}
          colorA={winner.silkColorA}
          colorB={winner.silkColorB}
          size={24}
          decorative
        />
        <span className="text-muted">{t('winnerLabel')}</span>
        <span className="font-semibold tabular-nums">
          {t('runnerNumber', { number: winner.number })}
        </span>
        <Link
          href={`/horses/${winner.slug}`}
          transitionTypes={['nav-forward']}
          className="inline-flex min-h-[44px] min-w-[44px] items-center px-1 font-semibold text-ink underline hover:bg-mist"
        >
          <span lang={winner.primaryLang}>{winner.displayName}</span>
        </Link>
      </div>
    );
  }

  return (
    <p
      data-testid="race-status-line"
      className="mt-2 flex min-h-[88px] content-center items-center text-[max(16px,0.94rem)] font-medium text-ink min-[900px]:min-h-[48px]"
    >
      {leadRunner
        ? t('leadingNow', { number: leadRunner.number, name: leadRunner.displayName })
        : t('readyAtGate')}
    </p>
  );
}
