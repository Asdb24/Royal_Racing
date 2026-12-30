import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { formatShortDate } from '@/lib/dates';
import type { OpenGateRaceDay } from '@/modules/gate';
import { buttonClasses } from '@/ui/button';
import { resolveProperName } from '@/ui/proper-name';

export function GateShiftPicker({
  openDays,
  selectedSlug,
  selectedGate,
  closedWarning,
  invalidGateWarning = false,
  isDemo = false,
}: {
  openDays: OpenGateRaceDay[];
  selectedSlug: string;
  selectedGate: string;
  closedWarning: boolean;
  invalidGateWarning?: boolean;
  isDemo?: boolean;
}) {
  const t = useTranslations('gate');
  const locale = useLocale() as Locale;
  const presets = [
    t('shift.presetMain'),
    t('shift.presetA'),
    t('shift.presetB'),
    t('shift.presetNorth'),
  ];
  const defaultDaySlug =
    openDays.find((d) => d.slug === selectedSlug)?.slug ?? openDays[0]?.slug ?? '';
  const defaultGate = invalidGateWarning ? '' : selectedGate.trim() || presets[0]!;

  return (
    <div className="mx-auto flex w-full max-w-[520px] min-w-0 flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 tabIndex={-1} className="text-[1.75rem] font-semibold text-ink">
          {t('shift.heading')}
        </h1>
        <p className="text-base text-muted">{t('shift.intro')}</p>
      </header>

      {closedWarning ? (
        <p
          role="alert"
          className="rounded-[6px] border-2 border-finish bg-surface p-4 text-base font-medium text-finish"
        >
          {t('shift.closedWarning')}
        </p>
      ) : null}

      {openDays.length === 0 ? (
        <section className="flex flex-col gap-2 rounded-[6px] border border-rule bg-surface p-6">
          <h2 className="text-[1.25rem] font-semibold text-ink">{t('shift.emptyTitle')}</h2>
          <p className="text-base text-muted">{t(isDemo ? 'shift.emptyDemoBody' : 'shift.emptyBody')}</p>
          {isDemo ? (
            <Link href={`/demo?next=${localizedPath(locale, '/admin/race-days')}`} className={`${buttonClasses('primary')} mt-2 self-start text-base`}>
              {t('shift.emptyDemoLink')}
            </Link>
          ) : null}
        </section>
      ) : (
        <form
          method="get"
          noValidate
          className="flex flex-col gap-6 rounded-[6px] border border-rule bg-surface p-5"
        >
          <div className="flex flex-col gap-2">
            <label htmlFor="gate-shift-day" className="text-base font-semibold text-ink">
              {t('shift.dayLabel')}
            </label>
            <select
              id="gate-shift-day"
              name="day"
              defaultValue={defaultDaySlug}
              required
              className="min-h-[48px] w-full min-w-0 rounded-[6px] border border-ink bg-paper px-3 text-base text-ink placeholder:text-muted"
            >
              {openDays.map((day) => {
                const name = resolveProperName({
                  nameEn: day.venueNameEn,
                  nameJa: day.venueNameJa,
                  locale,
                });
                return (
                  <option key={day.id} value={day.slug}>
                    {`${formatShortDate(day.onDate, locale)} · ${name.primary} (${day.admittedCount}/${day.totalTicketsCount})`}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="gate-shift-name" className="text-base font-semibold text-ink">
              {t('shift.gateLabel')}
            </label>
            <input
              id="gate-shift-name"
              name="gate"
              type="text"
              defaultValue={defaultGate}
              placeholder={t('shift.gatePlaceholder')}
              maxLength={64}
              list="gate-presets"
              required
              pattern=".*\S.*"
              aria-invalid={invalidGateWarning || undefined}
              aria-describedby={
                invalidGateWarning
                  ? 'gate-shift-name-error gate-shift-presets-hint'
                  : 'gate-shift-presets-hint'
              }
              className={`min-h-[48px] w-full min-w-0 rounded-[6px] bg-paper px-3 text-base text-ink placeholder:text-muted ${
                invalidGateWarning ? 'border-2 border-finish' : 'border border-ink'
              }`}
            />
            {invalidGateWarning ? (
              <p
                id="gate-shift-name-error"
                role="alert"
                className="mt-0.5 flex items-start gap-1.5 text-sm font-medium text-finish"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  className="mt-[0.18em] h-4 w-4 shrink-0 fill-none stroke-current"
                  strokeWidth="1.75"
                >
                  <path d="M8 2 1.5 13.5h13L8 2Z" strokeLinejoin="round" />
                  <path d="M8 6v4" strokeLinecap="round" />
                  <circle cx="8" cy="11.7" r="0.6" className="fill-current stroke-none" />
                </svg>
                <span>{t('result.authError.INVALID_GATE')}</span>
              </p>
            ) : null}
            <datalist id="gate-presets">
              {presets.map((preset) => (
                <option key={preset} value={preset} />
              ))}
            </datalist>
            <p id="gate-shift-presets-hint" className="text-base text-muted">
              {`${t('shift.gatePresetsLabel')}: ${presets.join(' / ')}`}
            </p>
          </div>

          <button type="submit" className={`${buttonClasses('primary')} w-full text-base`}>
            {t('shift.start')}
          </button>
        </form>
      )}
    </div>
  );
}
