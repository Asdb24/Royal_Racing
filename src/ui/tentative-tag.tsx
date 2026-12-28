import { useTranslations } from 'next-intl';

export interface TentativeTagProps {
  kind?: 'date' | 'time';
  className?: string;
}

export function TentativeTag({ kind = 'date', className }: TentativeTagProps) {
  const t = useTranslations('common.tentative');
  const base =
    'inline-flex min-h-[28px] items-center rounded-[4px] border border-dashed border-field bg-mist px-2.5 py-0.5 text-[max(16px,0.9rem)] leading-tight font-medium text-ink';

  return (
    <span className={className ? `${base} ${className}` : base}>
      {t(kind)}
    </span>
  );
}
