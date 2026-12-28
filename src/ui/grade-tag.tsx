import { useTranslations } from 'next-intl';

export type RaceGrade = 'G1' | 'G2' | 'G3' | 'L';
export type PendingRaceGrade = 'G1' | 'G2' | 'G3';

export interface GradeTagProps {
  grade: RaceGrade | null;
  localGrade?: string | null;
  obstacle?: boolean;
  pendingGrade?: PendingRaceGrade | null;
  className?: string;
}

export type GradeTagView =
  | { kind: 'international'; grade: RaceGrade; obstacle: boolean }
  | { kind: 'local'; label: string }
  | null;

const GRADE_STYLE: Record<RaceGrade, string> = {
  G1: 'border-ink bg-ink text-paper font-semibold',
  G2: 'border-[2px] border-ink bg-mist text-ink font-semibold',
  G3: 'border border-field bg-surface text-ink font-medium',
  L: 'border border-dashed border-field bg-surface text-ink font-medium',
};

const LOCAL_GRADE_STYLE = 'border border-dashed border-field bg-surface text-ink font-medium';

export function resolveGradeTagView({
  grade,
  localGrade = null,
  obstacle = false,
}: Pick<GradeTagProps, 'grade' | 'localGrade' | 'obstacle'>): GradeTagView {
  if (grade !== null) {
    return { kind: 'international', grade, obstacle: obstacle && grade !== 'L' };
  }
  const trimmed = localGrade?.trim() ?? '';
  if (trimmed.length > 0) {
    return { kind: 'local', label: trimmed };
  }
  return null;
}

export function GradeTag({
  grade,
  localGrade = null,
  obstacle = false,
  pendingGrade = null,
  className,
}: GradeTagProps) {
  const t = useTranslations('common.grade');
  const view = resolveGradeTagView({ grade, localGrade, obstacle });
  if (view === null && !pendingGrade) {
    return null;
  }

  const display =
    view === null
      ? null
      : view.kind === 'local'
        ? view.label
        : view.obstacle
          ? t('jumpPrefix', { grade: view.grade })
          : t(view.grade);
  const ariaText =
    view === null
      ? null
      : view.kind === 'local'
        ? t('ariaLabel', { grade: view.label })
        : view.obstacle
          ? t('jumpAriaLabel', { grade: view.grade })
          : t('ariaLabel', { grade: view.grade });
  const badgeStyle = view?.kind === 'international' ? GRADE_STYLE[view.grade] : LOCAL_GRADE_STYLE;

  return (
    <span className={className ? `inline-flex flex-wrap items-center gap-1.5 ${className}` : 'inline-flex flex-wrap items-center gap-1.5'}>
      {view !== null && display !== null && ariaText !== null ? (
        <span
          className={`inline-flex min-h-[28px] items-center rounded-[4px] px-2.5 py-0.5 text-[max(16px,0.9rem)] leading-tight tabular-nums ${badgeStyle}`}
        >
          <span className="sr-only">{ariaText}</span>
          <span aria-hidden="true">{display}</span>
        </span>
      ) : null}
      {pendingGrade ? (
        <span className="inline-flex min-h-[28px] items-center rounded-[4px] border border-dashed border-field bg-mist px-2 py-0.5 text-[max(16px,0.9rem)] leading-tight text-ink">
          {t('pending', { grade: pendingGrade })}
        </span>
      ) : null}
    </span>
  );
}
