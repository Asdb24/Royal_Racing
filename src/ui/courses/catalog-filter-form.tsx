'use client';

import { useId, useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { Button, buttonClasses } from '@/ui/button';
import type { FilterField } from '@/ui/filter-form';
import { captureFlipPositions } from './catalog-flip-store';
import './catalog-filter-form.css';

export interface CatalogFilterFormProps {
  action: string;
  fields: readonly FilterField[];
  activeSecondaryCount: number;
  hasActiveFilters?: boolean;
  resetHref?: string;
  flipListId?: string;
  toggleLabel: string;
  toggleCountLabel: string;
  submitLabel?: string;
  resetLabel?: string;
  heading?: string;
  className?: string;
}

function readFieldMap(fields: readonly FilterField[]): Record<string, string | boolean> {
  const map: Record<string, string | boolean> = {};
  for (const field of fields) {
    if (field.kind === 'checkbox') map[field.name] = Boolean(field.checked);
    else map[field.name] = field.value ?? '';
  }
  return map;
}

function buildFilterUrl(action: string, fields: readonly FilterField[], values: Record<string, string | boolean>): string {
  const params = new URLSearchParams();
  for (const field of fields) {
    const val = values[field.name];
    if (field.kind === 'checkbox') {
      if (val === true) params.set(field.name, field.value ?? '1');
    } else if (typeof val === 'string') {
      const trimmed = val.trim();
      const isDefaultSelect =
        field.kind === 'select' && field.allLabel === '' && trimmed === field.options[0]?.value;
      if (trimmed.length > 0 && !isDefaultSelect) {
        params.set(field.name, trimmed);
      }
    }
  }
  const qs = params.toString();
  return qs ? `${action}?${qs}` : action;
}

function SecondaryControl({
  field,
  idPrefix,
  value,
  onChange,
}: {
  field: FilterField;
  idPrefix: string;
  value: string | boolean;
  onChange: (name: string, next: string | boolean) => void;
}) {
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
          checked={Boolean(value)}
          onChange={(e) => onChange(field.name, e.target.checked)}
          className="h-5 w-5 accent-ink"
        />
        <span>{field.label}</span>
      </label>
    );
  }

  if (field.kind === 'select') {
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id} className="text-[0.9rem] font-medium text-ink">
          {field.label}
        </label>
        <select
          id={id}
          name={field.name}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(field.name, e.target.value)}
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
      </div>
    );
  }

  return null;
}

export function CatalogFilterForm({
  action,
  fields,
  activeSecondaryCount,
  hasActiveFilters = false,
  resetHref,
  flipListId,
  toggleLabel,
  toggleCountLabel,
  submitLabel,
  resetLabel,
  heading,
  className,
}: CatalogFilterFormProps) {
  const t = useTranslations('common.filter');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const idPrefix = `rr-cat-filter-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const localizedAction = localizedPath(locale, action);
  const resolvedResetHref = resetHref ?? action;
  const searchField = fields.find((f) => f.kind === 'search');
  const secondaryFields = fields.filter((f) => f.kind !== 'search');
  const fieldsSignature = JSON.stringify(readFieldMap(fields));
  const [prevSignature, setPrevSignature] = useState(fieldsSignature);
  const [values, setValues] = useState<Record<string, string | boolean>>(() => readFieldMap(fields));

  if (prevSignature !== fieldsSignature) {
    setPrevSignature(fieldsSignature);
    setValues(readFieldMap(fields));
  }

  const handleFieldChange = (name: string, next: string | boolean) => {
    setValues((prev) => ({ ...prev, [name]: next }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (flipListId) captureFlipPositions(flipListId);
    router.push(buildFilterUrl(action, fields, values), { scroll: false });
  };

  return (
    <form
      method="get"
      action={localizedAction}
      onSubmit={handleSubmit}
      role="search"
      aria-label={heading ?? t('heading')}
      className={
        className
          ? `border-y border-rule py-4 min-[768px]:py-5 ${className}`
          : 'border-y border-rule py-4 min-[768px]:py-5'
      }
    >
      {searchField && searchField.kind === 'search' ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${idPrefix}-${searchField.name}`} className="text-[0.9rem] font-medium text-ink">
            {searchField.label}
          </label>
          <div className="flex items-stretch gap-2">
            <input
              id={`${idPrefix}-${searchField.name}`}
              type="search"
              name={searchField.name}
              value={typeof values[searchField.name] === 'string' ? (values[searchField.name] as string) : ''}
              onChange={(e) => handleFieldChange(searchField.name, e.target.value)}
              placeholder={searchField.placeholder}
              className="min-h-[48px] min-w-0 flex-1 rounded-[6px] border border-field bg-surface px-3.5 text-base text-ink placeholder:text-muted"
            />
            <Button type="submit" variant="primary" className="min-h-[48px] shrink-0 px-5">
              {submitLabel ?? t('apply')}
            </Button>
          </div>
        </div>
      ) : null}

      {secondaryFields.length > 0 ? (
        <details
          open={activeSecondaryCount > 0}
          className="rr-catalog-filter-details mt-2.5 min-[768px]:mt-0"
        >
          <summary className="rr-catalog-filter-summary inline-flex min-h-[44px] items-center gap-2 rounded-[6px] border border-field bg-surface px-4 text-[0.9rem] font-medium text-ink hover:bg-mist">
            <span>{activeSecondaryCount > 0 ? toggleCountLabel : toggleLabel}</span>
          </summary>

          <div
            className={
              secondaryFields.length <= 2
                ? 'rr-catalog-filter-fields grid grid-cols-1 gap-4 min-[640px]:grid-cols-2 min-[1024px]:grid-cols-[repeat(auto-fit,minmax(160px,240px))]'
                : 'rr-catalog-filter-fields grid grid-cols-1 gap-4 min-[640px]:grid-cols-2 min-[1024px]:grid-cols-[repeat(auto-fit,minmax(160px,1fr))]'
            }
          >
            {secondaryFields.map((field) => (
              <SecondaryControl
                key={field.name}
                field={field}
                idPrefix={idPrefix}
                value={values[field.name] ?? (field.kind === 'checkbox' ? false : '')}
                onChange={handleFieldChange}
              />
            ))}
          </div>
        </details>
      ) : null}

      {hasActiveFilters ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Link
            href={resolvedResetHref}
            onClick={() => { if (flipListId) captureFlipPositions(flipListId); }}
            className={buttonClasses('quiet')}
          >
            {resetLabel ?? t('reset')}
          </Link>
        </div>
      ) : null}
    </form>
  );
}
