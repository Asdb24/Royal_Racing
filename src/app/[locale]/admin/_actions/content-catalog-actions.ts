'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { formatHorseLatestValues, formatJockeyLatestValues } from '@/lib/admin-content-stale';
import { revalidateContentTags } from '@/lib/page-data';
import { resolveProperName } from '@/ui/proper-name';
import {
  createAdminHorse,
  createAdminJockey,
  updateAdminHorse,
  updateAdminJockey,
  type HorseRawInput,
  type JockeyRawInput,
} from '@/modules/admin';
import {
  makeAdminSuccess,
  readAdminFormString,
  readAdminLocale,
  type AdminActionState,
} from './types';
import { contentErrorState } from './content-error-state';
import { readActionViewer } from './viewer';
import { parsePositiveInt } from './form-support';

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

export async function createHorseAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const input = readHorseInput(formData);
  const values = { ...input };
  const tContent = (k: string, v?: Record<string, string | number>) => t(k as 'errors.NOT_FOUND', v);
  const result = await createAdminHorse(db(), viewer, input);
  if (!result.ok) {
    return contentErrorState(prev, result.error, 'horse', values, { shared: tShared, content: tContent }, formatHorseLatestValues);
  }
  revalidateContentTags(['horses', 'venues']);
  revalidatePath(localizedPath(locale, '/admin/horses'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  const displayName = resolveProperName({ nameEn: result.value.name, nameJa: result.value.nameJa, locale }).primary;
  return makeAdminSuccess(prev, t('horseCreated', { name: displayName }), { version: result.value.version, createdSlug: result.value.slug });
}

export async function updateHorseAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const id = parsePositiveInt(readAdminFormString(formData, 'id'));
  const expectedVersion = parsePositiveInt(readAdminFormString(formData, 'version'));
  const input = readHorseInput(formData);
  const values = { ...input };
  const tContent = (k: string, v?: Record<string, string | number>) => t(k as 'errors.NOT_FOUND', v);
  const result = await updateAdminHorse(db(), viewer, { id, expectedVersion, input });
  if (!result.ok) {
    return contentErrorState(prev, result.error, 'horse', values, { shared: tShared, content: tContent }, formatHorseLatestValues);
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
  const tContent = (k: string, v?: Record<string, string | number>) => t(k as 'errors.NOT_FOUND', v);
  const result = await createAdminJockey(db(), viewer, input);
  if (!result.ok) {
    return contentErrorState(prev, result.error, 'jockey', values, { shared: tShared, content: tContent }, formatJockeyLatestValues);
  }
  revalidateContentTags(['horses']);
  revalidatePath(localizedPath(locale, '/admin/jockeys'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  const displayName = resolveProperName({ nameEn: result.value.name, nameJa: result.value.nameJa, locale }).primary;
  return makeAdminSuccess(prev, t('jockeyCreated', { name: displayName }), { version: result.value.version, createdSlug: result.value.slug });
}

export async function updateJockeyAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const id = parsePositiveInt(readAdminFormString(formData, 'id'));
  const expectedVersion = parsePositiveInt(readAdminFormString(formData, 'version'));
  const input = readJockeyInput(formData);
  const values = { ...input };
  const tContent = (k: string, v?: Record<string, string | number>) => t(k as 'errors.NOT_FOUND', v);
  const result = await updateAdminJockey(db(), viewer, { id, expectedVersion, input });
  if (!result.ok) {
    return contentErrorState(prev, result.error, 'jockey', values, { shared: tShared, content: tContent }, formatJockeyLatestValues);
  }
  revalidateContentTags(['horses']);
  revalidatePath(localizedPath(locale, '/admin/jockeys'));
  revalidatePath(localizedPath(locale, `/admin/jockeys/${result.value.slug}`));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('jockeySaved'), { version: result.value.version, values });
}
