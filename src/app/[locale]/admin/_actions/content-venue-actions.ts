'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { formatFieldIssue, formatVenueTransitionIssue } from '@/lib/admin-content-errors';
import { revalidateContentTags } from '@/lib/page-data';
import {
  createAdminVenue,
  createAdminVenueEvent,
  updateAdminVenue,
  updateAdminVenueEvent,
  type AdminVenueEventRow,
  type AdminVenueRow,
  type ContentMutationError,
  type VenueEventRawInput,
  type VenueRawInput,
} from '@/modules/admin';
import {
  makeAdminError,
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
  type AdminFieldError,
  type StaleValueItem,
} from './types';
import { readActionViewer } from './viewer';

const MAX_PG_INT4 = 2_147_483_647;

function parsePosInt(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) && num >= 1 && num <= MAX_PG_INT4 ? num : 0;
}

function readMultiField(formData: FormData, key: string): string {
  const parts = formData
    .getAll(key)
    .filter((v): v is string => typeof v === 'string')
    .flatMap((v) => v.split(';'))
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
  return [...new Set(parts)].join(';');
}

function readVenueInput(formData: FormData): VenueRawInput {
  return {
    slug: readAdminFormString(formData, 'slug'),
    name_en: readAdminFormString(formData, 'name_en'),
    name_ja: readAdminFormString(formData, 'name_ja'),
    country: readAdminFormString(formData, 'country'),
    region: readAdminFormString(formData, 'region'),
    timezone: readAdminFormString(formData, 'timezone'),
    lat: readAdminFormString(formData, 'lat'),
    lng: readAdminFormString(formData, 'lng'),
    surface: readMultiField(formData, 'surface'),
    direction: readAdminFormString(formData, 'direction'),
    discipline: readMultiField(formData, 'discipline'),
    organiser: readAdminFormString(formData, 'organiser'),
    status: readAdminFormString(formData, 'status'),
    circumference_m: readAdminFormString(formData, 'circumference_m'),
    source_url: readAdminFormString(formData, 'source_url'),
  };
}

function readEventInput(formData: FormData): VenueEventRawInput {
  return {
    year: readAdminFormString(formData, 'year'),
    on_date: readAdminFormString(formData, 'on_date'),
    kind: readAdminFormString(formData, 'kind'),
    title_en: readAdminFormString(formData, 'title_en'),
    title_ja: readAdminFormString(formData, 'title_ja'),
    title_vi: readAdminFormString(formData, 'title_vi'),
    summary_en: readAdminFormString(formData, 'summary_en'),
    summary_ja: readAdminFormString(formData, 'summary_ja'),
    summary_vi: readAdminFormString(formData, 'summary_vi'),
    body_en: readAdminFormString(formData, 'body_en'),
    body_ja: readAdminFormString(formData, 'body_ja'),
    body_vi: readAdminFormString(formData, 'body_vi'),
    featured: formData.get('featured') === 'true' || formData.get('featured') === 'on' ? 'true' : 'false',
    horse_slugs: readAdminFormString(formData, 'horse_slugs'),
    source_url: readAdminFormString(formData, 'source_url'),
  };
}

type FieldLabelFn = (key: string) => string;

function venueLatestValues(row: AdminVenueRow, label: FieldLabelFn): StaleValueItem[] {
  return [
    { label: label('version'), value: String(row.version) },
    { label: label('name_en'), value: row.nameEn },
    { label: label('name_ja'), value: row.nameJa ?? '-' },
    { label: label('country'), value: row.country },
    { label: label('region'), value: row.region },
    { label: label('timezone'), value: row.timezone },
    { label: label('status'), value: row.status },
    { label: label('surface'), value: row.surface.join(';') },
    { label: label('discipline'), value: row.disciplines.join(';') },
    { label: label('source_url'), value: row.sourceUrl },
  ];
}

function eventLatestValues(row: AdminVenueEventRow, label: FieldLabelFn): StaleValueItem[] {
  return [
    { label: label('version'), value: String(row.version) },
    { label: label('year'), value: String(row.year) },
    { label: label('on_date'), value: row.onDate ?? '-' },
    { label: label('kind'), value: row.kind },
    { label: label('title_en'), value: row.titleEn },
    { label: label('summary_en'), value: row.summaryEn },
    { label: label('featured'), value: row.featured ? 'true' : 'false' },
    { label: label('horse_slugs'), value: row.horseSlugs.join(';') || '-' },
    { label: label('source_url'), value: row.sourceUrl },
  ];
}

function mapContentError<T>(
  prev: AdminActionState,
  error: ContentMutationError<T>,
  prefix: string,
  values: Record<string, string>,
  msgs: { unauth: string; forbidden: string; notFound: string; dupSlug: string; dupEvent: string; stale: string },
  formatLatest: (row: T) => StaleValueItem[],
  tContent: (key: string, params?: Record<string, string | number>) => string,
): AdminActionState {
  if (error === 'UNAUTHENTICATED') return makeAdminError(prev, [{ message: msgs.unauth }], { values });
  if (error === 'FORBIDDEN') return makeAdminError(prev, [{ message: msgs.forbidden }], { values });
  if (error === 'NOT_FOUND') return makeAdminError(prev, [{ message: msgs.notFound }], { values });
  if (error === 'DUPLICATE_SLUG') return makeAdminError(prev, [{ fieldId: `${prefix}-slug`, message: msgs.dupSlug }], { values });
  if (error === 'DUPLICATE_EVENT') return makeAdminError(prev, [{ fieldId: `${prefix}-title_en`, message: msgs.dupEvent }], { values });
  if (error.code === 'STALE') {
    return makeAdminError(prev, [{ fieldId: 'stale-conflict-heading', message: msgs.stale }], { values, stale: true, latestValues: formatLatest(error.current) });
  }
  if (error.code === 'TRANSITION_BLOCKED') {
    return makeAdminError(
      prev,
      error.reasons.map((issue) => ({ message: formatVenueTransitionIssue(issue, tContent) })),
      { values },
    );
  }
  const fieldErrs: AdminFieldError[] = Object.entries(error.fields).map(([key, issue]) => ({
    fieldId: key === '_form' ? undefined : `${prefix}-${key}`,
    message: formatFieldIssue(issue, tContent),
  }));
  return makeAdminError(prev, fieldErrs, { values });
}

export async function createVenueAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const input = readVenueInput(formData);
  const values = { ...input };
  const label: FieldLabelFn = (k) => t(`fields.${k}` as 'fields.version');
  const result = await createAdminVenue(db(), viewer, input);
  if (!result.ok) {
    return mapContentError(prev, result.error, 'venue', values, {
      unauth: tShared('unauthenticated'), forbidden: tShared('unauthorized'), notFound: t('errors.NOT_FOUND'),
      dupSlug: t('errors.DUPLICATE_SLUG'), dupEvent: t('errors.DUPLICATE_EVENT'), stale: t('errors.STALE'),
    }, (row) => venueLatestValues(row, label), (k, v) => t(k as 'errors.NOT_FOUND', v));
  }
  revalidateContentTags(['venues', 'races']);
  revalidatePath(localizedPath(locale, '/admin/venues'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('venueCreated', { name: result.value.nameEn }), {
    version: result.value.version, createdSlug: result.value.slug,
  });
}

export async function updateVenueAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const id = parsePosInt(readAdminFormString(formData, 'id'));
  const expectedVersion = parsePosInt(readAdminFormString(formData, 'version'));
  const input = readVenueInput(formData);
  const values = { ...input };
  const label: FieldLabelFn = (k) => t(`fields.${k}` as 'fields.version');
  const result = await updateAdminVenue(db(), viewer, { id, expectedVersion, input });
  if (!result.ok) {
    return mapContentError(prev, result.error, 'venue', values, {
      unauth: tShared('unauthenticated'), forbidden: tShared('unauthorized'), notFound: t('errors.NOT_FOUND'),
      dupSlug: t('errors.DUPLICATE_SLUG'), dupEvent: t('errors.DUPLICATE_EVENT'), stale: t('errors.STALE'),
    }, (row) => venueLatestValues(row, label), (k, v) => t(k as 'errors.NOT_FOUND', v));
  }
  revalidateContentTags(['venues', 'races']);
  revalidatePath(localizedPath(locale, '/admin/venues'));
  revalidatePath(localizedPath(locale, `/admin/venues/${result.value.slug}`));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('venueSaved'), { version: result.value.version, values });
}

export async function createVenueEventAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const venueSlug = readAdminFormString(formData, 'venueSlug').trim();
  const input = readEventInput(formData);
  const values = { ...input };
  const label: FieldLabelFn = (k) => t(`fields.${k}` as 'fields.version');
  const result = await createAdminVenueEvent(db(), viewer, { venueSlug, input });
  if (!result.ok) {
    return mapContentError(prev, result.error, 'event', values, {
      unauth: tShared('unauthenticated'), forbidden: tShared('unauthorized'), notFound: t('errors.NOT_FOUND'),
      dupSlug: t('errors.DUPLICATE_SLUG'), dupEvent: t('errors.DUPLICATE_EVENT'), stale: t('errors.STALE'),
    }, (row) => eventLatestValues(row, label), (k, v) => t(k as 'errors.NOT_FOUND', v));
  }
  revalidateContentTags(['venues', 'horses']);
  revalidatePath(localizedPath(locale, `/admin/venues/${venueSlug}`));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('eventCreated', { title: result.value.titleEn }), { version: result.value.version, createdSlug: String(result.value.id) });
}

export async function updateVenueEventAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const venueSlug = readAdminFormString(formData, 'venueSlug').trim();
  const eventId = parsePosInt(readAdminFormString(formData, 'eventId'));
  const expectedVersion = parsePosInt(readAdminFormString(formData, 'version'));
  const input = readEventInput(formData);
  const values = { ...input };
  const label: FieldLabelFn = (k) => t(`fields.${k}` as 'fields.version');
  const result = await updateAdminVenueEvent(db(), viewer, { venueSlug, eventId, expectedVersion, input });
  if (!result.ok) {
    return mapContentError(prev, result.error, 'event', values, {
      unauth: tShared('unauthenticated'), forbidden: tShared('unauthorized'), notFound: t('errors.NOT_FOUND'),
      dupSlug: t('errors.DUPLICATE_SLUG'), dupEvent: t('errors.DUPLICATE_EVENT'), stale: t('errors.STALE'),
    }, (row) => eventLatestValues(row, label), (k, v) => t(k as 'errors.NOT_FOUND', v));
  }
  revalidateContentTags(['venues', 'horses']);
  revalidatePath(localizedPath(locale, `/admin/venues/${venueSlug}`));
  revalidatePath(localizedPath(locale, `/admin/venues/${venueSlug}/events/${eventId}`));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('eventSaved'), { version: result.value.version, values });
}
