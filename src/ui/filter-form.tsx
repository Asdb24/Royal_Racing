import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { Button, buttonClasses } from '@/ui/button';

export interface FilterOption {
  value: string;
  label: string;
}

export type FilterField =
  | {
      kind: 'select';
      name: string;
      label: string;
      value?: string;
      allLabel?: string;
      options: readonly FilterOption[];
    }
  | {
      kind: 'search';
      name: string;
      label: string;
      value?: string;
      placeholder?: string;
    }
  | {
      kind: 'checkbox';
      name: string;
      label: string;
      value?: string;
      checked?: boolean;
    };

export interface FilterFormProps {
  action: string;
  fields: readonly FilterField[];
  hiddenFields?: Readonly<Record<string, string>>;
  hasActiveFilters?: boolean;
  resetHref?: string;
  submitLabel?: string;
  resetLabel?: string;
  heading?: string;
  className?: string;
}

function FilterFieldControl({ field, idPrefix }: { field: FilterField; idPrefix: string }) {
  const allFallback = useTranslations('common.filter')('all');
  const id = `${idPrefix}-${field.name}`;

  if (field.kind === 'checkbox') {
    return (
      <label
        htmlFor={id}
        className="inline-flex min-h-[48px] w-fit cursor-pointer items-center gap-2.5 self-end rounded-[6px] border border-field bg-surface px-4 text-base text-ink hover:bg-mist has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-ink"
      >
        <input
          id={id}
          type="checkbox"
          name={field.name}
          value={field.value ?? '1'}
          defaultChecked={field.checked ?? false}
          className="h-5 w-5 shrink-0 accent-ink"
        />
        <span>{field.label}</span>
      </label>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-[0.92rem] font-medium text-ink">
        {field.label}
      </label>
      {field.kind === 'select' ? (
        <select
          id={id}
          name={field.name}
          defaultValue={field.value ?? ''}
          className="min-h-[48px] w-full rounded-[6px] border border-field bg-surface px-3.5 text-base text-ink"
        >
          {field.allLabel !== '' ? (
            <option value="">{field.allLabel ?? allFallback}</option>
          ) : null}
          {field.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type="search"
          name={field.name}
          defaultValue={field.value ?? ''}
          placeholder={field.placeholder}
          className="min-h-[48px] w-full rounded-[6px] border border-field bg-surface px-3.5 text-base text-ink placeholder:text-muted"
        />
      )}
    </div>
  );
}

export function FilterForm({
  action,
  fields,
  hiddenFields,
  hasActiveFilters = false,
  resetHref,
  submitLabel,
  resetLabel,
  heading,
  className,
}: FilterFormProps) {
  const t = useTranslations('common.filter');
  const locale = useLocale() as Locale;
  const idPrefix = `rr-filter-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const localizedAction = localizedPath(locale, action);
  const resolvedResetHref = resetHref ?? action;

  return (
    <form
      method="get"
      action={localizedAction}
      role="search"
      aria-label={heading ?? t('heading')}
      className={
        className
          ? `border-y border-rule py-5 ${className}`
          : 'border-y border-rule py-5'
      }
    >
      {hiddenFields
        ? Object.entries(hiddenFields).map(([key, value]) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))
        : null}

      <div className="grid grid-cols-1 gap-4 min-[640px]:grid-cols-2 min-[1024px]:grid-cols-[repeat(auto-fit,minmax(160px,1fr))]">
        {fields.map((field) => (
          <FilterFieldControl key={field.name} field={field} idPrefix={idPrefix} />
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" className="min-h-[48px]">
          {submitLabel ?? t('apply')}
        </Button>
        {hasActiveFilters ? (
          <Link href={resolvedResetHref} className={buttonClasses('quiet')}>
            {resetLabel ?? t('reset')}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
