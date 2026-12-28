import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import {
  buildPageHref,
  visiblePageItems,
  type PaginationSearchParams,
} from '@/ui/pagination';

export interface AdminPaginationProps {
  pathname: string;
  page: number;
  pages: number;
  searchParams?: PaginationSearchParams;
}

const LINK_BASE =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] border px-3 text-base tabular-nums no-underline';

export function AdminPagination({
  pathname,
  page,
  pages,
  searchParams,
}: AdminPaginationProps) {
  const t = useTranslations('common.pagination');
  if (pages <= 1) return null;

  const current = Math.min(Math.max(1, Math.trunc(page)), pages);
  const items = visiblePageItems(current, pages);

  return (
    <nav
      aria-label={t('nav')}
      className="flex flex-wrap items-center gap-2 pt-4"
    >
      {current > 1 ? (
        <Link
          href={buildPageHref(pathname, searchParams, current - 1)}
          rel="prev"
          className={`${LINK_BASE} border-field bg-surface text-ink hover:bg-mist`}
        >
          {t('previous')}
        </Link>
      ) : null}

      <ul className="flex list-none flex-wrap items-center gap-1.5 p-0">
        {items.map((item, idx) =>
          item === 'ellipsis' ? (
            <li
              key={`ellipsis-${idx}`}
              aria-hidden="true"
              className="inline-flex min-h-[44px] min-w-[28px] items-center justify-center text-base text-muted"
            >
              …
            </li>
          ) : (
            <li key={item}>
              <Link
                href={buildPageHref(pathname, searchParams, item)}
                aria-label={t('page', { page: item })}
                aria-current={item === current ? 'page' : undefined}
                className={
                  item === current
                    ? `${LINK_BASE} border-ink bg-ink font-semibold text-paper`
                    : `${LINK_BASE} border-field bg-surface text-ink hover:bg-mist`
                }
              >
                {item}
              </Link>
            </li>
          ),
        )}
      </ul>

      {current < pages ? (
        <Link
          href={buildPageHref(pathname, searchParams, current + 1)}
          rel="next"
          className={`${LINK_BASE} border-field bg-surface text-ink hover:bg-mist`}
        >
          {t('next')}
        </Link>
      ) : null}

      <span className="ml-2 text-[0.9rem] text-muted tabular-nums">
        {t('status', { page: current, pages })}
      </span>
    </nav>
  );
}
