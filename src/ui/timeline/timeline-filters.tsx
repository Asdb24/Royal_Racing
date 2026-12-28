import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { EVENT_KINDS, type EventKind } from './decade-index';

export interface TimelineFiltersProps {
  venueSlug: string;
  activeKind?: EventKind;
  totalCount: number;
  counts: Record<EventKind, number>;
}

const CHIP_BASE =
  'rr-timeline-chip inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border px-4 text-[0.9rem] font-medium no-underline whitespace-nowrap';

export function TimelineFilters({
  venueSlug,
  activeKind,
  totalCount,
  counts,
}: TimelineFiltersProps) {
  const t = useTranslations('courses');
  const basePath = `/venues/${venueSlug}`;

  return (
    <nav aria-label={t('filterTimelineLabel')} className="mt-6">
      <ul className="flex list-none flex-wrap gap-2 p-0">
        <li>
          <Link
            href={basePath}
            aria-current={!activeKind ? 'true' : undefined}
            className={
              !activeKind
                ? `${CHIP_BASE} border-ink bg-ink text-paper`
                : `${CHIP_BASE} border-field bg-surface text-ink hover:bg-mist`
            }
          >
            <span>{t('filterAll')}</span>
            <span className="tabular-nums opacity-85">({totalCount})</span>
          </Link>
        </li>
        {EVENT_KINDS.map((kind) => {
          const isActive = activeKind === kind;
          if (counts[kind] === 0 && !isActive) return null;
          return (
            <li key={kind}>
              <Link
                href={`${basePath}?kind=${kind}`}
                aria-current={isActive ? 'true' : undefined}
                className={
                  isActive
                    ? `${CHIP_BASE} border-ink bg-ink text-paper`
                    : `${CHIP_BASE} border-field bg-surface text-ink hover:bg-mist`
                }
              >
                <span>{t(`eventKinds.${kind}`)}</span>
                <span className="tabular-nums opacity-85">({counts[kind]})</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
