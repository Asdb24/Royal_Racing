'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { formatFieldIssue, formatVenueTransitionIssue } from '@/lib/admin-content-errors';
import { revalidateContentTags } from '@/lib/page-data';
import {
  createAdminHorse,
  createAdminJockey,
  updateAdminHorse,
  updateAdminJockey,
  type AdminHorseRow,
  type AdminJockeyRow,
  type ContentMutationError,
  type HorseRawInput,
  type JockeyRawInput,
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

function readBoolField(formData: FormData, key: string): 'true' | 'false' {
  const val = formData.get(key);
  return val === 'true' || val === 'on' ? 'true' : 'false';
}

function readHorseInput(formData: FormData): HorseRawInput {
  return {
    slug: readAdminFormString(formData, 'slug'),
    name: readAdminFormString(formData, 'name'),
    name_ja: readAdminFormString(formData, 'name_ja'),
    country: readAdminFormString(formData, 'country'),
    foaled_year: readAdminFormString(formData, 'foaled_year'),
    sex: readAdminFormString(formData, 'sex'),
    starts: readAdminFormString(formData, 'starts'),
    wins: readAdminFormString(formData, 'wins'),
    record_as_of: readAdminFormString(formData, 'record_as_of'),
    active: readBoolField(formData, 'active'),
    legend: readBoolField(formData, 'legend'),
    silk_pattern: readAdminFormString(formData, 'silk_pattern'),
    silk_color_a: readAdminFormString(formData, 'silk_color_a'),
    silk_color_b: readAdminFormString(formData, 'silk_color_b'),
    source_url: readAdminFormString(formData, 'source_url'),
  };
}

function readJockeyInput(formData: FormData): JockeyRawInput {
  return {
    slug: readAdminFormString(formData, 'slug'),
    name: readAdminFormString(formData, 'name'),
    name_ja: readAdminFormString(formData, 'name_ja'),
    country: readAdminFormString(formData, 'country'),
    note_en: readAdminFormString(formData, 'note_en'),
    note_ja: readAdminFormString(formData, 'note_ja'),
    note_vi: readAdminFormString(formData, 'note_vi'),
    source_url: readAdminFormString(formData, 'source_url'),
  };
}

type FieldLabelFn = (key: string) => string;

function horseLatestValues(row: AdminHorseRow, label: FieldLabelFn): StaleValueItem[] {
  return [
    { label: label('version'), value: String(row.version) },
    { label: label('name'), value: row.name },
    { label: label('name_ja'), value: row.nameJa ?? '-' },
    { label: label('country'), value: row.country },
    { label: label('record'), value: `${row.wins}/${row.starts}` },
    { label: label('active'), value: row.active ? 'true' : 'false' },
    { label: label('legend'), value: row.legend ? 'true' : 'false' },
    { label: label('source_url'), value: row.sourceUrl },
  ];
}

function jockeyLatestValues(row: AdminJockeyRow, label: FieldLabelFn): StaleValueItem[] {
  return [
    { label: label('version'), value: String(row.version) },
    { label: label('name'), value: row.name },
    { label: label('name_ja'), value: row.nameJa ?? '-' },
    { label: label('country'), value: row.country },
    { label: label('note_en'), value: row.noteEn },
    { label: label('source_url'), value: row.sourceUrl },
  ];
}

function mapCatalogError<T>(
  prev: AdminActionState,
  error: ContentMutationError<T>,
  prefix: string,
  values: Record<string, string>,
  msgs: { unauth: string; forbidden: string; notFound: string; dupSlug: string; stale: string },
  formatLatest: (row: T) => StaleValueItem[],
  tContent: (key: string, params?: Record<string, string | number>) => string,
): AdminActionState {
  if (error === 'UNAUTHENTICATED') return makeAdminError(prev, [{ message: msgs.unauth }], { values });
  if (error === 'FORBIDDEN') return makeAdminError(prev, [{ message: msgs.forbidden }], { values });
  if (error === 'NOT_FOUND') return makeAdminError(prev, [{ message: msgs.notFound }], { values });
  if (error === 'DUPLICATE_SLUG') return makeAdminError(prev, [{ fieldId: `${prefix}-slug`, message: msgs.dupSlug }], { values });
  if (error === 'DUPLICATE_EVENT') return makeAdminError(prev, [{ message: msgs.dupSlug }], { values });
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

export async function createHorseAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const input = readHorseInput(formData);
  const values = { ...input };
  const label: FieldLabelFn = (k) => t(`fields.${k}` as 'fields.version');
  const result = await createAdminHorse(db(), viewer, input);
  if (!result.ok) {
    return mapCatalogError(prev, result.error, 'horse', values, {
      unauth: tShared('unauthenticated'), forbidden: tShared('unauthorized'), notFound: t('errors.NOT_FOUND'),
      dupSlug: t('errors.DUPLICATE_SLUG'), stale: t('errors.STALE'),
    }, (row) => horseLatestValues(row, label), (k, v) => t(k as 'errors.NOT_FOUND', v));
  }
  revalidateContentTags(['horses', 'venues']);
  revalidatePath(localizedPath(locale, '/admin/horses'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('horseCreated', { name: result.value.name }), { version: result.value.version, createdSlug: result.value.slug });
}

export async function updateHorseAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const id = parsePosInt(readAdminFormString(formData, 'id'));
  const expectedVersion = parsePosInt(readAdminFormString(formData, 'version'));
  const input = readHorseInput(formData);
  const values = { ...input };
  const label: FieldLabelFn = (k) => t(`fields.${k}` as 'fields.version');
  const result = await updateAdminHorse(db(), viewer, { id, expectedVersion, input });
  if (!result.ok) {
    return mapCatalogError(prev, result.error, 'horse', values, {
      unauth: tShared('unauthenticated'), forbidden: tShared('unauthorized'), notFound: t('errors.NOT_FOUND'),
      dupSlug: t('errors.DUPLICATE_SLUG'), stale: t('errors.STALE'),
    }, (row) => horseLatestValues(row, label), (k, v) => t(k as 'errors.NOT_FOUND', v));
  }
  revalidateContentTags(['horses', 'venues']);
  revalidatePath(localizedPath(locale, '/admin/horses'));
  revalidatePath(localizedPath(locale, `/admin/horses/${result.value.slug}`));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('horseSaved'), { version: result.value.version, values });
}

export async function createJockeyAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const input = readJockeyInput(formData);
  const values = { ...input };
  const label: FieldLabelFn = (k) => t(`fields.${k}` as 'fields.version');
  const result = await createAdminJockey(db(), viewer, input);
  if (!result.ok) {
    return mapCatalogError(prev, result.error, 'jockey', values, {
      unauth: tShared('unauthenticated'), forbidden: tShared('unauthorized'), notFound: t('errors.NOT_FOUND'),
      dupSlug: t('errors.DUPLICATE_SLUG'), stale: t('errors.STALE'),
    }, (row) => jockeyLatestValues(row, label), (k, v) => t(k as 'errors.NOT_FOUND', v));
  }
  revalidateContentTags(['horses']);
  revalidatePath(localizedPath(locale, '/admin/jockeys'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('jockeyCreated', { name: result.value.name }), { version: result.value.version, createdSlug: result.value.slug });
}

export async function updateJockeyAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const id = parsePosInt(readAdminFormString(formData, 'id'));
  const expectedVersion = parsePosInt(readAdminFormString(formData, 'version'));
  const input = readJockeyInput(formData);
  const values = { ...input };
  const label: FieldLabelFn = (k) => t(`fields.${k}` as 'fields.version');
  const result = await updateAdminJockey(db(), viewer, { id, expectedVersion, input });
  if (!result.ok) {
    return mapCatalogError(prev, result.error, 'jockey', values, {
      unauth: tShared('unauthenticated'), forbidden: tShared('unauthorized'), notFound: t('errors.NOT_FOUND'),
      dupSlug: t('errors.DUPLICATE_SLUG'), stale: t('errors.STALE'),
    }, (row) => jockeyLatestValues(row, label), (k, v) => t(k as 'errors.NOT_FOUND', v));
  }
  revalidateContentTags(['horses']);
  revalidatePath(localizedPath(locale, '/admin/jockeys'));
  revalidatePath(localizedPath(locale, `/admin/jockeys/${result.value.slug}`));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('jockeySaved'), { version: result.value.version, values });
}
