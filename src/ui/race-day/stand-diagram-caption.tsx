import { useTranslations } from 'next-intl';
import type { StandSummary } from '@/ui/seats/types';

export interface StandDiagramCaptionProps {
  stand: StandSummary | undefined;
  priceText?: string;
  isSelected: boolean;
}

/**
 * Fixed reserved-height caption beneath the stand diagram so swapping active
 * stands on hover, focus, or scroll causes zero layout shift and zero live-region spam.
 */
export function StandDiagramCaption({
  stand,
  priceText,
  isSelected,
}: StandDiagramCaptionProps) {
  const t = useTranslations('raceDay');
  if (!stand) {
    return (
      <div
        data-testid="stand-diagram-caption"
        data-caption-state="empty"
        className="mt-3 flex min-h-[8.5rem] flex-col justify-start gap-1.5 border-t border-rule pt-3 sm:min-h-[6.5rem]"
      />
    );
  }

  return (
    <div
      data-testid="stand-diagram-caption"
      data-stand-code={stand.code}
      data-caption-state={isSelected ? 'selected' : 'preview'}
      className="mt-3 flex min-h-[8.5rem] flex-col justify-start gap-1.5 border-t border-rule pt-3 sm:min-h-[6.5rem]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-base font-semibold text-ink">{stand.name}</span>
          <span
            className={`inline-flex items-center rounded-[4px] border px-2 py-0.5 text-[max(16px,0.89rem)] font-medium leading-tight ${
              isSelected
                ? 'border-ink bg-ink text-paper'
                : 'border-turf bg-surface text-ink'
            }`}
          >
            {isSelected ? t('standSelected') : t('standPreviewing')}
          </span>
        </div>
        {priceText ? (
          <span className="whitespace-nowrap text-base font-semibold tabular-nums text-ink">
            {priceText}
          </span>
        ) : null}
      </div>
      <p className="rr-prose m-0 text-[max(16px,0.92rem)] leading-snug text-muted">
        {stand.viewLabel}
      </p>
    </div>
  );
}
