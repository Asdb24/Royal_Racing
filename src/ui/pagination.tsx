import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';

export type PaginationSearchParams = Record<string, string | string[] | undefined>;
export type PageItem = number | 'ellipsis';

export interface PaginationProps {
  pathname: string;
  page: number;
  pages: number;
  searchParams?: PaginationSearchParams;
  label?: string;
  className?: string;
}

export function buildPageHref(
  pathname: string,
  searchParams: PaginationSearchParams | undefined,
  targetPage: number,
): string {
  const params = new URLSearchParams();
  if (searchParams) {
    for (const [key, value] of Object.entries(searchParams)) {
      if (key === 'page' || value === undefined) continue;
      if (Array.isArray(value)) {
        for (const entry of value) {
          if (entry.trim().length > 0) params.append(key, entry);
        }
      } else if (value.trim().length > 0) {
        params.set(key, value);
      }
    }
  }
  if (targetPage > 1) {
    params.set('page', String(targetPage));
  }
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function visiblePageItems(current: number, total: number): PageItem[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const items: PageItem[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) items.push('ellipsis');
  for (let p = start; p <= end; p += 1) {
    items.push(p);
  }
  if (current === 1 && !items.includes(3)) {
    items.splice(items.indexOf(2) + 1, 0, 3);
  }
  if (current === total && !items.includes(total - 2)) {
    items.splice(items.indexOf(total - 1), 0, total - 2);
  }
  if (end < total - 1) items.push('ellipsis');
  items.push(total);
  return items;
}

const LINK_BASE =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] border px-3 text-base tabular-nums no-underline';
const STEP_LINK =
  'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-[6px] border px-2.5 text-[max(16px,0.9rem)] tabular-nums no-underline min-[640px]:px-3 min-[640px]:text-base';

export function Pagination({
  pathname,
  page,
  pages,
  searchParams,
  label,
  className,
}: PaginationProps) {
  const t = useTranslations('common.pagination');
  if (pages <= 1) return null;

  const current = Math.min(Math.max(1, Math.trunc(page)), pages);
  const items = visiblePageItems(current, pages);

  return (
    <nav
      aria-label={label ?? t('nav')}
      className={
        className
          ? `flex flex-wrap items-center justify-between gap-2 min-[640px]:justify-start ${className}`
          : 'flex flex-wrap items-center justify-between gap-2 min-[640px]:justify-start'
      }
    >
      {current > 1 ? (
        <Link
          href={buildPageHref(pathname, searchParams, current - 1)}
          rel="prev"
          className={`${STEP_LINK} order-1 border-field bg-surface text-ink hover:bg-mist`}
        >
          {t('previous')}
        </Link>
      ) : (
        <span aria-hidden="true" className="order-1 min-w-[44px] min-[640px]:hidden" />
      )}

      <ul className="order-2 hidden list-none flex-wrap items-center gap-1.5 p-0 min-[640px]:flex">
        {items.map((item, idx) =>
          item === 'ellipsis' ? (
            <li
              key={`ellipsis-${idx}`}
              aria-hidden="true"
              className="inline-flex min-h-[44px] min-w-[28px] items-center justify-center text-muted"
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
          className={`${STEP_LINK} order-3 border-field bg-surface text-ink hover:bg-mist`}
        >
          {t('next')}
        </Link>
      ) : (
        <span aria-hidden="true" className="order-3 min-w-[44px] min-[640px]:hidden" />
      )}

      <span className="order-2 shrink-0 whitespace-nowrap text-[max(16px,0.9rem)] text-muted tabular-nums min-[640px]:order-4 min-[640px]:ml-2">
        {t('status', { page: current, pages })}
      </span>
    </nav>
  );
}
