import { useTranslations } from 'next-intl';
import type { VenueStatus } from './venue-filters';
import './catalog-badges.css';

export interface VenueStatusBadgeProps {
  status: VenueStatus;
  className?: string;
}

const STATUS_STYLE: Record<VenueStatus, string> = {
  active: 'rr-badge-solid border-ink bg-ink text-paper',
  seasonal: 'border-dashed border-ink bg-surface text-ink',
  suspended: 'border-dashed border-field bg-mist text-ink',
  closed: 'border-2 border-ink bg-mist text-ink',
};

export function VenueStatusBadge({ status, className }: VenueStatusBadgeProps) {
  const t = useTranslations('courses.status');
  const base =
    'inline-flex min-h-[28px] items-center rounded-[4px] border px-2.5 py-0.5 text-sm leading-tight font-medium whitespace-nowrap';

  return (
    <span className={className ? `${base} ${STATUS_STYLE[status]} ${className}` : `${base} ${STATUS_STYLE[status]}`}>
      {t(status)}
    </span>
  );
}
