import { useTranslations } from 'next-intl';

export type RaceGrade = 'G1' | 'G2' | 'G3' | 'L';
export type PendingRaceGrade = 'G1' | 'G2' | 'G3';

export interface GradeTagProps {
  grade: RaceGrade;
  obstacle?: boolean;
  pendingGrade?: PendingRaceGrade | null;
  className?: string;
}

const GRADE_STYLE: Record<RaceGrade, string> = {
  G1: 'border-ink bg-ink text-paper font-semibold',
  G2: 'border-[2px] border-ink bg-mist text-ink font-semibold',
  G3: 'border border-field bg-surface text-ink font-medium',
  L: 'border border-dashed border-field bg-surface text-ink font-medium',
};

export function GradeTag({
  grade,
  obstacle = false,
  pendingGrade = null,
  className,
}: GradeTagProps) {
  const t = useTranslations('common.grade');
  const display = obstacle && grade !== 'L' ? t('jumpPrefix', { grade }) : t(grade);
  const ariaText = obstacle && grade !== 'L' ? t('jumpAriaLabel', { grade }) : t('ariaLabel', { grade });

  return (
    <span className={className ? `inline-flex flex-wrap items-center gap-1.5 ${className}` : 'inline-flex flex-wrap items-center gap-1.5'}>
      <span
        className={`inline-flex min-h-[28px] items-center rounded-[4px] px-2.5 py-0.5 text-[max(16px,0.9rem)] leading-tight tabular-nums ${GRADE_STYLE[grade]}`}
      >
        <span className="sr-only">{ariaText}</span>
        <span aria-hidden="true">{display}</span>
      </span>
      {pendingGrade ? (
        <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-dashed border-field bg-mist px-2 py-0.5 text-[max(16px,0.9rem)] leading-tight text-ink">
          {t('pending', { grade: pendingGrade })}
        </span>
      ) : null}
    </span>
  );
}
