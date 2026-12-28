import { useTranslations } from 'next-intl';
import type { Discipline } from '@/modules/race-days';

export interface DisciplineTagProps {
  discipline: Discipline;
  className?: string;
}

export function DisciplineTag({ discipline, className }: DisciplineTagProps) {
  const t = useTranslations('common.discipline');
  if (discipline === 'gallop') {
    return null;
  }

  const label = t(discipline);
  const ariaLabel = t('ariaLabel', { discipline: label });
  const baseClass =
    'inline-flex min-h-[28px] items-center rounded-[4px] border border-field bg-mist px-2.5 py-0.5 text-[0.92rem] leading-tight font-medium text-ink';

  return (
    <span className={className ? `${baseClass} ${className}` : baseClass}>
      <span className="sr-only">{ariaLabel}</span>
      <span aria-hidden="true">{label}</span>
    </span>
  );
}
