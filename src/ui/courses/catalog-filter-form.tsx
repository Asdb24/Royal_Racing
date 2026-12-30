'use client';

import { useId, useRef, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { localizedPath } from '@/i18n/paths';
import type { Locale } from '@/i18n/routing';
import { sanitizeTextInput } from '@/lib/cache-keys';
import { dropMismatchedRegion, type RegionPair } from '@/lib/region-match';
import { Button, buttonClasses } from '@/ui/button';
import type { FilterField } from '@/ui/filter-form';
import { FilterFocusLink } from '@/ui/filter-focus-link';
import { useFilterFormSync } from '@/ui/filter-form-sync';
import { captureFlipPositions } from './catalog-flip-store';
import './catalog-filter-form.css';

export interface CatalogFilterFormProps {
  action: string;
  fields: readonly FilterField[];
  activeSecondaryCount: number;
  hasActiveFilters?: boolean;
  resetHref?: string;
  flipListId?: string;
  page?: number;
  regions?: readonly RegionPair[];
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

function buildNormalizedSubmission(
  form: HTMLFormElement,
  fields: readonly FilterField[],
  regions?: readonly RegionPair[],
): { normalized: Record<string, string | boolean>; queryString: string } {
  const data = new FormData(form);
  const params = new URLSearchParams();
  const normalized: Record<string, string | boolean> = {};
  const country = sanitizeTextInput(String(data.get('country') ?? ''), 10);

  for (const field of fields) {
    if (field.kind === 'checkbox') {
      const checked = data.has(field.name);
      normalized[field.name] = checked;
      if (checked) params.set(field.name, field.value ?? '1');
      continue;
    }
    const raw = data.get(field.name);
    const str = typeof raw === 'string' ? raw : '';
    const cleaned =
      field.kind === 'search'
        ? sanitizeTextInput(str, 80) ?? ''
        : field.name === 'region' && regions
          ? dropMismatchedRegion(country, sanitizeTextInput(str, 80), regions) ?? ''
          : str.trim();
    normalized[field.name] = cleaned;
    const isDefaultSelect =
      field.kind === 'select' && field.allLabel === '' && cleaned === field.options[0]?.value;
    if (cleaned.length > 0 && !isDefaultSelect) {
      params.set(field.name, cleaned);
    }
  }
  return { normalized, queryString: params.toString() };
}

function SecondaryControl({
  field,
  idPrefix,
}: {
  field: FilterField;
  idPrefix: string;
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
          defaultChecked={Boolean(field.checked)}
          className="h-5 w-5 shrink-0 accent-ink"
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
  page = 1,
  regions,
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
  const formRef = useRef<HTMLFormElement>(null);
  const idPrefix = `rr-cat-filter-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const localizedAction = localizedPath(locale, action);
  const resolvedResetHref = resetHref ?? action;
  const searchField = fields.find((f) => f.kind === 'search');
  const secondaryFields = fields.filter((f) => f.kind !== 'search');
  const values = readFieldMap(fields);
  const navSignature = JSON.stringify({ ...values, page: String(page) });

  const { markSubmittedAndNormalize } = useFilterFormSync({
    containerRef: formRef,
    values,
    navSignature,
    regions,
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { normalized, queryString } = buildNormalizedSubmission(
      event.currentTarget,
      fields,
      regions,
    );
    markSubmittedAndNormalize(normalized);
    if (flipListId) captureFlipPositions(flipListId);
    router.push(queryString ? `${action}?${queryString}` : action, { scroll: false });
  };

  return (
    <form
      ref={formRef}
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
              defaultValue={searchField.value ?? ''}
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
              <SecondaryControl key={field.name} field={field} idPrefix={idPrefix} />
            ))}
          </div>
        </details>
      ) : null}

      {hasActiveFilters ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <FilterFocusLink
            href={resolvedResetHref}
            focusIntent={{ kind: 'search' }}
            onClick={() => { if (flipListId) captureFlipPositions(flipListId); }}
            className={buttonClasses('quiet')}
          >
            {resetLabel ?? t('reset')}
          </FilterFocusLink>
        </div>
      ) : null}
    </form>
  );
}
