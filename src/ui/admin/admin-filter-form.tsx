import { useId } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { Button, buttonClasses } from '@/ui/button';

export interface AdminFilterOption {
  value: string;
  label: string;
}

export type AdminFilterField =
  | {
      kind: 'select';
      name: string;
      label: string;
      value?: string;
      options: readonly AdminFilterOption[];
    }
  | {
      kind: 'search';
      name: string;
      label: string;
      value?: string;
      placeholder?: string;
      hint?: string;
    };

export interface AdminFilterFormProps {
  action: string;
  fields: readonly AdminFilterField[];
  submitLabel: string;
  hasActiveFilters: boolean;
}

export function AdminFilterForm({
  action,
  fields,
  submitLabel,
  hasActiveFilters,
}: AdminFilterFormProps) {
  const t = useTranslations('common.filter');
  const locale = useLocale() as Locale;
  const idPrefix = `rr-admin-filter-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const localizedAction = localizedPath(locale, action);

  return (
    <form
      method="get"
      action={localizedAction}
      role="search"
      aria-label={t('heading')}
      className="border-y border-rule py-5"
    >
      <div className="grid grid-cols-1 gap-4 min-[640px]:grid-cols-2 min-[1024px]:grid-cols-[repeat(auto-fit,minmax(170px,1fr))]">
        {fields.map((field) => {
          const id = `${idPrefix}-${field.name}`;
          return (
            <div key={field.name} className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={id} className="text-sm font-medium text-ink">
                {field.label}
              </label>
              {field.kind === 'select' ? (
                <select
                  key={`${field.name}:${field.value ?? ''}`}
                  id={id}
                  name={field.name}
                  defaultValue={field.value ?? ''}
                  className="min-h-[48px] w-full rounded-[6px] border border-field bg-surface px-3.5 text-base text-ink"
                >
                  <option value="">{t('all')}</option>
                  {field.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <input
                    key={`${field.name}:${field.value ?? ''}`}
                    id={id}
                    type="search"
                    name={field.name}
                    defaultValue={field.value ?? ''}
                    placeholder={field.placeholder}
                    aria-describedby={field.hint ? `${id}-hint` : undefined}
                    className="min-h-[48px] w-full rounded-[6px] border border-field bg-surface px-3.5 text-base text-ink placeholder:text-muted"
                  />
                  {field.hint ? (
                    <p id={`${id}-hint`} className="text-sm text-muted">
                      {field.hint}
                    </p>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" className="min-h-[48px]">
          {submitLabel}
        </Button>
        {hasActiveFilters ? (
          <Link href={action} className={buttonClasses('quiet')}>
            {t('reset')}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
