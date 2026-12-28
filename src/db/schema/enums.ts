import { pgEnum } from 'drizzle-orm/pg-core';

export const countryEnum = pgEnum('country', ['US', 'JP']);
export const venueSurfaceEnum = pgEnum('venue_surface', ['dirt', 'turf', 'synthetic']);
export const directionEnum = pgEnum('direction', ['left', 'right', 'straight']);
export const disciplineEnum = pgEnum('discipline', ['gallop', 'harness', 'banei']);
export const organiserEnum = pgEnum('organiser', ['JRA', 'NAR', 'US']);
export const venueStatusEnum = pgEnum('venue_status', ['active', 'seasonal', 'suspended', 'closed']);
export const eventKindEnum = pgEnum('event_kind', [
  'founding',
  'record',
  'victory',
  'shock',
  'building',
]);
export const raceDayStatusEnum = pgEnum('race_day_status', [
  'draft',
  'on_sale',
  'closed',
  'finished',
  'cancelled',
]);
export const dateStatusEnum = pgEnum('date_status', ['confirmed', 'tentative']);
export const dateRuleEnum = pgEnum('date_rule', [
  'first-sat-may',
  'day-before-first-sat-may',
  'offset-from-anchor',
]);
export const gradeEnum = pgEnum('grade', ['G1', 'G2', 'G3', 'L']);
export const pendingGradeEnum = pgEnum('pending_grade', ['G1', 'G2', 'G3']);
export const raceSurfaceEnum = pgEnum('race_surface', ['dirt', 'turf', 'synthetic', 'jump']);
export const sourceGroupEnum = pgEnum('source_group', [
  'jra-graded',
  'jra-listed',
  'nar-dirt',
  'us-graded',
  'us-listed',
  'nar-local',
  'banei',
  'us-harness',
]);
export const standCodeEnum = pgEnum('stand_code', ['bend', 'main', 'finish', 'standing']);
export const standKindEnum = pgEnum('stand_kind', ['reserved', 'general']);
export const currencyEnum = pgEnum('currency', ['USD', 'JPY']);
export const horseSexEnum = pgEnum('horse_sex', ['horse', 'mare', 'gelding']);
export const silkPatternEnum = pgEnum('silk_pattern', ['chevron', 'hoop', 'diamond', 'spot']);
