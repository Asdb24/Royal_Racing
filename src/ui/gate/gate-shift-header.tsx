'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { GateDayStats } from '@/modules/gate';
import { ProperName } from '@/ui/proper-name';

export function GateShiftHeader({
  stats,
  gateName,
  soundOn,
  vibrateOn,
  hideStatusRole = false,
  togglesDisabled = false,
  onToggleSound,
  onToggleVibrate,
}: {
  stats: GateDayStats;
  gateName: string;
  soundOn: boolean;
  vibrateOn: boolean;
  hideStatusRole?: boolean;
  togglesDisabled?: boolean;
  onToggleSound: () => void;
  onToggleVibrate: () => void;
}) {
  const t = useTranslations('gate');
  const locale = useLocale() as Locale;

  return (
    <header className="flex flex-col gap-3 rounded-[6px] border border-rule bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h1
            tabIndex={-1}
            className="break-words text-[1.4rem] font-semibold text-ink"
          >
            <ProperName nameEn={stats.venueNameEn} nameJa={stats.venueNameJa} locale={locale} />
          </h1>
          <p className="text-base text-muted">{`${formatShortDate(stats.onDate, locale)} · ${gateName}`}</p>
        </div>
        <Link
          href="/gate"
          className="inline-flex min-h-[44px] items-center rounded-[6px] border border-ink bg-paper px-3 text-base font-medium text-ink hover:bg-mist"
        >
          {t('shift.change')}
        </Link>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3">
        <p
          role={hideStatusRole ? undefined : 'status'}
          className="text-[1.125rem] font-semibold text-ink tabular-nums"
        >
          {`${t('stats.label')}: ${t('stats.count', { admitted: stats.admittedCount, total: stats.totalTicketsCount })}`}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={togglesDisabled}
            aria-pressed={soundOn}
            onClick={onToggleSound}
            className={`min-h-[44px] rounded-[6px] border px-3 text-base font-medium disabled:cursor-not-allowed disabled:border-field disabled:bg-mist disabled:text-muted ${
              soundOn ? 'border-ink bg-ink text-paper' : 'border-ink bg-paper text-ink'
            }`}
          >
            {`${t('toggles.sound')}: ${soundOn ? t('toggles.on') : t('toggles.off')}`}
          </button>
          <button
            type="button"
            disabled={togglesDisabled}
            aria-pressed={vibrateOn}
            onClick={onToggleVibrate}
            className={`min-h-[44px] rounded-[6px] border px-3 text-base font-medium disabled:cursor-not-allowed disabled:border-field disabled:bg-mist disabled:text-muted ${
              vibrateOn ? 'border-ink bg-ink text-paper' : 'border-ink bg-paper text-ink'
            }`}
          >
            {`${t('toggles.vibrate')}: ${vibrateOn ? t('toggles.on') : t('toggles.off')}`}
          </button>
        </div>
      </div>
    </header>
  );
}
