import { Link } from '@/i18n/navigation';
import { buttonClasses } from '@/ui/button';
import type { FilterFocusIntent } from '@/ui/filter-focus';
import { FilterFocusLink } from '@/ui/filter-focus-link';

export interface EmptyStateAction {
  href: string;
  label: string;
  variant?: 'primary' | 'quiet';
  /** Set when the link only changes this page's filters, so keyboard focus has somewhere to go. */
  focusIntent?: FilterFocusIntent;
}

function EmptyStateLink({
  action,
  defaultVariant,
}: {
  action: EmptyStateAction;
  defaultVariant: 'primary' | 'quiet';
}) {
  const className = buttonClasses(action.variant ?? defaultVariant);
  if (action.focusIntent) {
    return (
      <FilterFocusLink href={action.href} focusIntent={action.focusIntent} className={className}>
        {action.label}
      </FilterFocusLink>
    );
  }
  return (
    <Link href={action.href} className={className}>
      {action.label}
    </Link>
  );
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
          {action ? <EmptyStateLink action={action} defaultVariant="primary" /> : null}
          {secondaryAction ? (
            <EmptyStateLink action={secondaryAction} defaultVariant="quiet" />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
