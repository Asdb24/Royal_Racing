import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';

const LINK_BASE =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] border px-3 text-base tabular-nums no-underline';

export function RecoveryPagination({
  paramName,
  page,
  pages,
  otherParamName,
  otherPage,
  ariaLabel,
}: {
  paramName: 'refundPage' | 'jobPage';
  page: number;
  pages: number;
  otherParamName: 'refundPage' | 'jobPage';
  otherPage: number;
  ariaLabel?: string;
}) {
  const t = useTranslations('common.pagination');
  if (pages <= 1) return null;

  const hrefFor = (targetPage: number) => {
    const qs = new URLSearchParams();
    qs.set(paramName, String(targetPage));
    if (otherPage > 1) qs.set(otherParamName, String(otherPage));
    return `/admin/recovery?${qs.toString()}`;
  };

  return (
    <nav aria-label={ariaLabel ?? t('nav')} className="flex flex-wrap items-center gap-2 pt-3">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} rel="prev" className={`${LINK_BASE} border-field bg-surface text-ink hover:bg-mist`}>
          {t('previous')}
        </Link>
      ) : null}
      <span className="px-2 text-base text-muted tabular-nums">
        {t('status', { page, pages })}
      </span>
      {page < pages ? (
        <Link href={hrefFor(page + 1)} rel="next" className={`${LINK_BASE} border-field bg-surface text-ink hover:bg-mist`}>
          {t('next')}
        </Link>
      ) : null}
    </nav>
  );
}
