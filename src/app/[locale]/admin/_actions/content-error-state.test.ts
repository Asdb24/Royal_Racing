import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/db/testing';
import { users } from '@/db/schema';
import {
  createAdminHorse, createAdminJockey, createAdminVenue, createAdminVenueEvent, type ContentMutationError,
} from '@/modules/admin';
import en from '../../../../../messages/en/admin.json' with { type: 'json' };
import ja from '../../../../../messages/ja/admin.json' with { type: 'json' };
import vi from '../../../../../messages/vi/admin.json' with { type: 'json' };
import { contentErrorState } from './content-error-state';
import { INITIAL_ADMIN_ACTION_STATE } from './types';

const blank = <K extends string>(...keys: K[]) => Object.fromEntries(keys.map((k) => [k, '!'])) as Record<K, string>;
const admin = { id: 'a', name: 'A', email: 'a@example.com', emailVerified: true, role: 'admin' as const, locale: 'en' as const };

async function refusals(): Promise<Array<['venue' | 'event' | 'horse' | 'jockey', ContentMutationError<unknown>]>> {
  const db = await createTestDb();
  await db.insert(users).values({ id: 'a', name: 'A', email: 'a@example.com', emailVerified: true, role: 'admin' });
  const horse = blank('slug', 'name', 'name_ja', 'country', 'foaled_year', 'sex', 'starts', 'wins', 'record_as_of', 'active', 'legend', 'silk_pattern', 'silk_color_a', 'silk_color_b', 'source_url');
  const jockey = blank('slug', 'name', 'name_ja', 'country', 'note_en', 'note_ja', 'note_vi', 'source_url');
  const venue = blank('slug', 'name_en', 'name_ja', 'country', 'region', 'timezone', 'lat', 'lng', 'surface', 'direction', 'discipline', 'organiser', 'status', 'circumference_m', 'source_url');
  const event = blank('year', 'on_date', 'kind', 'title_en', 'title_ja', 'title_vi', 'summary_en', 'summary_ja', 'summary_vi', 'body_en', 'body_ja', 'body_vi', 'featured', 'horse_slugs', 'source_url');
  const results = [
    ['horse', await createAdminHorse(db, admin, horse)],
    ['jockey', await createAdminJockey(db, admin, jockey)],
    ['venue', await createAdminVenue(db, admin, venue)],
    ['event', await createAdminVenueEvent(db, admin, { venueSlug: 'tokyo', input: event })],
  ] as const;
  return results.map(([prefix, result]) => {
    if (result.ok) throw new Error(`${prefix} accepted nonsense`);
    return [prefix, result.error as ContentMutationError<unknown>];
  });
}

describe('content form errors', () => {
  it('name their field in every language, so equal messages stay apart without JavaScript', async () => {
    const all = await refusals();
    for (const [locale, messages] of [['en', en], ['ja', ja], ['vi', vi]] as const) {
      const t = createTranslator({
        locale, messages: messages.admin.content as unknown as Record<string, never>,
        onError: (error) => { throw error; },
      }) as unknown as (key: string, params?: Record<string, string | number>) => string;
      for (const [prefix, error] of all) {
        const state = contentErrorState(INITIAL_ADMIN_ACTION_STATE, error, prefix, {}, { shared: String, content: t }, () => []);
        const onFields = state.errors.filter((item) => item.fieldId);
        expect(onFields.length, `${locale} ${prefix}`).toBeGreaterThan(2);
        for (const item of onFields) expect(item.fieldLabel, item.fieldId).toBeTruthy();
      }
    }
  });
});
