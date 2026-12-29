'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { db } from '@/db/client';
import { localizedPath } from '@/i18n/paths';
import { formatEventLatestValues, formatVenueLatestValues } from '@/lib/admin-content-stale';
import { revalidateContentTags } from '@/lib/page-data';
import { resolveProperName } from '@/ui/proper-name';
import {
  createAdminVenue,
  createAdminVenueEvent,
  updateAdminVenue,
  updateAdminVenueEvent,
  type VenueEventRawInput,
  type VenueRawInput,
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

export async function createVenueAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const input = readVenueInput(formData);
  const values = { ...input };
  const tContent = (k: string, v?: Record<string, string | number>) => t(k as 'errors.NOT_FOUND', v);
  const result = await createAdminVenue(db(), viewer, input);
  if (!result.ok) {
    return contentErrorState(prev, result.error, 'venue', values, { shared: tShared, content: tContent }, formatVenueLatestValues);
  }
  revalidateContentTags(['venues', 'races']);
  revalidatePath(localizedPath(locale, '/admin/venues'));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  const venueName = resolveProperName({ nameEn: result.value.nameEn, nameJa: result.value.nameJa, locale }).primary;
  return makeAdminSuccess(prev, t('venueCreated', { name: venueName }), {
    version: result.value.version, createdSlug: result.value.slug,
  });
}

export async function updateVenueAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const id = parsePositiveInt(readAdminFormString(formData, 'id'));
  const expectedVersion = parsePositiveInt(readAdminFormString(formData, 'version'));
  const input = readVenueInput(formData);
  const values = { ...input };
  const tContent = (k: string, v?: Record<string, string | number>) => t(k as 'errors.NOT_FOUND', v);
  const result = await updateAdminVenue(db(), viewer, { id, expectedVersion, input });
  if (!result.ok) {
    return contentErrorState(prev, result.error, 'venue', values, { shared: tShared, content: tContent }, formatVenueLatestValues);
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
  const tContent = (k: string, v?: Record<string, string | number>) => t(k as 'errors.NOT_FOUND', v);
  const result = await createAdminVenueEvent(db(), viewer, { venueSlug, input });
  if (!result.ok) {
    return contentErrorState(prev, result.error, 'event', values, { shared: tShared, content: tContent }, formatEventLatestValues);
  }
  revalidateContentTags(['venues', 'horses']);
  revalidatePath(localizedPath(locale, `/admin/venues/${venueSlug}`));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  const eventTitle = locale === 'ja' ? result.value.titleJa : locale === 'vi' ? result.value.titleVi : result.value.titleEn;
  return makeAdminSuccess(prev, t('eventCreated', { title: eventTitle }), { version: result.value.version, createdSlug: String(result.value.id) });
}

export async function updateVenueEventAction(prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const locale = readAdminLocale(formData);
  const tShared = await getTranslations({ locale, namespace: 'admin.shared' });
  const t = await getTranslations({ locale, namespace: 'admin.content' });
  const viewer = await readActionViewer();
  const venueSlug = readAdminFormString(formData, 'venueSlug').trim();
  const eventId = parsePositiveInt(readAdminFormString(formData, 'eventId'));
  const expectedVersion = parsePositiveInt(readAdminFormString(formData, 'version'));
  const input = readEventInput(formData);
  const values = { ...input };
  const tContent = (k: string, v?: Record<string, string | number>) => t(k as 'errors.NOT_FOUND', v);
  const result = await updateAdminVenueEvent(db(), viewer, { venueSlug, eventId, expectedVersion, input });
  if (!result.ok) {
    return contentErrorState(prev, result.error, 'event', values, { shared: tShared, content: tContent }, formatEventLatestValues);
  }
  revalidateContentTags(['venues', 'horses']);
  revalidatePath(localizedPath(locale, `/admin/venues/${venueSlug}`));
  revalidatePath(localizedPath(locale, `/admin/venues/${venueSlug}/events/${eventId}`));
  revalidatePath(localizedPath(locale, '/admin/audit'));
  return makeAdminSuccess(prev, t('eventSaved'), { version: result.value.version, values });
}
