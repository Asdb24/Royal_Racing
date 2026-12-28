import type { getTranslations } from 'next-intl/server';
import type { parseVenueFilters } from '@/ui/courses';
import type { FilterField } from '@/ui/filter-form';

type CoursesTranslator = Awaited<ReturnType<typeof getTranslations<'courses'>>>;
type EffectiveVenueFilters = ReturnType<typeof parseVenueFilters>;

function buildVenueSelectFields(
  t: CoursesTranslator,
  effectiveFilters: EffectiveVenueFilters,
  regionOptions: Array<{ value: string; label: string }>,
): FilterField[] {
  return [
    {
      kind: 'select',
      name: 'country',
      label: t('filters.country'),
      value: effectiveFilters.country,
      options: [
        { value: 'JP', label: t('countries.JP') },
        { value: 'US', label: t('countries.US') },
      ],
    },
    {
      kind: 'select',
      name: 'region',
      label: t('filters.region'),
      value: effectiveFilters.region,
      options: regionOptions,
    },
    {
      kind: 'select',
      name: 'status',
      label: t('filters.status'),
      value: effectiveFilters.status,
      options: [
        { value: 'active', label: t('status.active') },
        { value: 'seasonal', label: t('status.seasonal') },
        { value: 'suspended', label: t('status.suspended') },
        { value: 'closed', label: t('status.closed') },
      ],
    },
    {
      kind: 'select',
      name: 'surface',
      label: t('filters.surface'),
      value: effectiveFilters.surface,
      options: [
        { value: 'turf', label: t('surfaces.turf') },
        { value: 'dirt', label: t('surfaces.dirt') },
        { value: 'synthetic', label: t('surfaces.synthetic') },
      ],
    },
    {
      kind: 'select',
      name: 'sort',
      label: t('sortLabel'),
      value: effectiveFilters.sort,
      allLabel: '',
      options: [
        { value: 'upcoming', label: t('sort.upcoming') },
        { value: 'name', label: t('sort.name') },
      ],
    },
  ];
}

export function buildVenueFilterFields(
  t: CoursesTranslator,
  effectiveFilters: EffectiveVenueFilters,
  regionOptions: Array<{ value: string; label: string }>,
): FilterField[] {
  return [
    {
      kind: 'search',
      name: 'q',
      label: t('filters.search'),
      value: effectiveFilters.q,
      placeholder: t('filters.searchPlaceholder'),
    },
    ...buildVenueSelectFields(t, effectiveFilters, regionOptions),
  ];
}
