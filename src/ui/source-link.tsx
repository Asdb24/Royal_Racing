import { useTranslations } from 'next-intl';

export interface SourceLinkProps {
  href: string;
  label?: string;
  className?: string;
}

export function formatSourceDomain(href: string): string | null {
  try {
    const parsed = new URL(href);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return null;
    }
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return null;
  }
}

export function SourceLink({ href, label, className }: SourceLinkProps) {
  const t = useTranslations('common.source');
  const domain = formatSourceDomain(href);
  if (!domain) return null;

  const base =
    'inline-flex min-h-[44px] min-w-[44px] items-center gap-1 text-[max(16px,0.9rem)] text-ink underline hover:bg-mist';

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className ? `${base} ${className}` : base}
    >
      <span>{label ?? `${t('label')}: ${domain}`}</span>
      <span className="sr-only"> {t('opensNewTab')}</span>
    </a>
  );
}
