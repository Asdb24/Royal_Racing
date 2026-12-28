import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';

export interface EmptyStateAction {
  href: string;
  label: string;
  variant?: 'primary' | 'quiet';
}

export interface EmptyStateProps {
  title: string;
  body: string;
  action?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  headingLevel?: 2 | 3;
  className?: string;
}

export function EmptyState({
  title,
  body,
  action,
  secondaryAction,
  headingLevel = 2,
  className,
}: EmptyStateProps) {
  const HeadingTag = headingLevel === 3 ? 'h3' : 'h2';

  return (
    <div
      className={
        className
          ? `border-t-[4px] border-ink bg-mist px-6 py-8 ${className}`
          : 'border-t-[4px] border-ink bg-mist px-6 py-8'
      }
    >
      <HeadingTag className="text-[1.4rem] font-semibold text-ink">
        {title}
      </HeadingTag>
      <p className="rr-prose mt-2.5 text-muted">{body}</p>
      {action || secondaryAction ? (
        <div className="mt-5 flex flex-wrap gap-3">
          {action ? (
            <Link
              href={action.href}
              className={buttonClasses(action.variant ?? 'primary')}
            >
              {action.label}
            </Link>
          ) : null}
          {secondaryAction ? (
            <Link
              href={secondaryAction.href}
              className={buttonClasses(secondaryAction.variant ?? 'quiet')}
            >
              {secondaryAction.label}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
