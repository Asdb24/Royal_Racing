import type { FieldIssue, VenueTransitionIssue } from '@/modules/admin';

export type AdminTranslator = (key: string, values?: Record<string, string | number>) => string;

const OPTION_KEY_MAP: Readonly<Record<string, string>> = {
  JP: 'options.country.JP',
  US: 'options.country.US',
  dirt: 'options.surface.dirt',
  turf: 'options.surface.turf',
  synthetic: 'options.surface.synthetic',
  jump: 'options.surface.jump',
  left: 'options.direction.left',
  right: 'options.direction.right',
  straight: 'options.direction.straight',
  gallop: 'options.discipline.gallop',
  harness: 'options.discipline.harness',
  banei: 'options.discipline.banei',
  active: 'options.venueStatus.active',
  seasonal: 'options.venueStatus.seasonal',
  suspended: 'options.venueStatus.suspended',
  closed: 'options.venueStatus.closed',
  founding: 'options.eventKind.founding',
  record: 'options.eventKind.record',
  victory: 'options.eventKind.victory',
  shock: 'options.eventKind.shock',
  building: 'options.eventKind.building',
  horse: 'options.sex.horse',
  mare: 'options.sex.mare',
  gelding: 'options.sex.gelding',
  chevron: 'options.silk.chevron',
  hoop: 'options.silk.hoop',
  diamond: 'options.silk.diamond',
  spot: 'options.silk.spot',
  JRA: 'options.organiser.JRA',
  NAR: 'options.organiser.NAR',
  true: 'options.bool.yes',
  false: 'options.bool.no',
};

export function translateCountry(code: string, tContent: AdminTranslator): string {
  const trimmed = code.trim();
  if (trimmed === 'JP') return tContent('options.country.JP');
  if (trimmed === 'US') return tContent('options.country.US');
  return trimmed;
}

export function translateOptionToken(token: string, tContent: AdminTranslator): string {
  const trimmed = token.trim();
  if (Object.hasOwn(OPTION_KEY_MAP, trimmed)) {
    return tContent(OPTION_KEY_MAP[trimmed]!);
  }
  return trimmed;
}

export function translateOptionList(raw: string, tContent: AdminTranslator): string {
  const tokens = raw.split(/[,;]/).map((part) => part.trim()).filter((part) => part.length > 0);
  if (tokens.length === 0) return raw.trim();
  const isOrganiserList = tokens.includes('JRA') || tokens.includes('NAR');
  return tokens
    .map((tok) => {
      if (isOrganiserList && tok === 'US') return tContent('options.organiser.US');
      return translateOptionToken(tok, tContent);
    })
    .join(', ');
}

export function formatFieldIssue(issue: FieldIssue, tContent: AdminTranslator): string {
  switch (issue.code) {
    case 'SLUG_FORMAT': return tContent('validation.SLUG_FORMAT');
    case 'NUL_CHAR': return tContent('validation.NUL_CHAR');
    case 'REQUIRED': return tContent('validation.REQUIRED');
    case 'INVALID_URL': return tContent('validation.INVALID_URL');
    case 'INVALID_DATE': return tContent('validation.INVALID_DATE');
    case 'INVALID_OPTIONAL_DATE': return tContent('validation.INVALID_OPTIONAL_DATE');
    case 'INVALID_TIMEZONE': return tContent('validation.INVALID_TIMEZONE');
    case 'INVALID_BOOL': return tContent('validation.INVALID_BOOL');
    case 'INVALID_NUMBER': return tContent('validation.INVALID_NUMBER');
    case 'NUMBER_OUT_OF_RANGE': return tContent('validation.NUMBER_OUT_OF_RANGE', { min: issue.min, max: issue.max });
    case 'INVALID_INTEGER': return tContent('validation.INVALID_INTEGER');
    case 'INTEGER_OUT_OF_RANGE': return tContent('validation.INTEGER_OUT_OF_RANGE', { min: issue.min, max: issue.max });
    case 'INVALID_OPTIONAL_POSITIVE_INT': return tContent('validation.INVALID_OPTIONAL_POSITIVE_INT', { max: issue.max });
    case 'INVALID_TIME': return tContent('validation.INVALID_TIME');
    case 'EMPTY_LIST':
      return tContent('validation.EMPTY_LIST', { allowed: translateOptionList(issue.allowed, tContent) });
    case 'INVALID_LIST_VALUE':
      return tContent('validation.INVALID_LIST_VALUE', {
        value: translateOptionToken(issue.value, tContent),
        allowed: translateOptionList(issue.allowed, tContent),
      });
    case 'DUPLICATE_LIST_VALUE':
      return tContent('validation.DUPLICATE_LIST_VALUE', { value: translateOptionToken(issue.value, tContent) });
    case 'INVALID_OPTION':
      return tContent('validation.INVALID_OPTION', { allowed: translateOptionList(issue.allowed, tContent) });
    case 'OBSTACLE_SURFACE_MISMATCH': return tContent('validation.OBSTACLE_SURFACE_MISMATCH');
    case 'INVALID_HEX_COLOR': return tContent('validation.INVALID_HEX_COLOR');
    case 'WINS_EXCEEDS_STARTS': return tContent('validation.WINS_EXCEEDS_STARTS');
    case 'RECORD_DATE_REQUIRED_WHEN_ACTIVE': return tContent('validation.RECORD_DATE_REQUIRED_WHEN_ACTIVE');
    case 'INVALID_HORSE_SLUGS': return tContent('validation.INVALID_HORSE_SLUGS');
    case 'EVENT_DATE_YEAR_MISMATCH': return tContent('validation.EVENT_DATE_YEAR_MISMATCH');
    case 'ANCHOR_RULE_MISMATCH': return tContent('validation.ANCHOR_RULE_MISMATCH');
    case 'ANCHOR_SELF_REFERENCE': return tContent('validation.ANCHOR_SELF_REFERENCE', { slug: issue.slug });
    case 'HORSE_SLUGS_NOT_FOUND': return tContent('validation.HORSE_SLUGS_NOT_FOUND', { missing: issue.missing });
    case 'INVALID_VALUE': return tContent('validation.INVALID_VALUE');
  }
}

export function formatVenueTransitionIssue(issue: VenueTransitionIssue, tContent: AdminTranslator): string {
  switch (issue.code) {
    case 'VENUE_HAS_FUTURE_OPEN_DAYS':
      return tContent('transitions.VENUE_HAS_FUTURE_OPEN_DAYS', {
        status: tContent(`options.venueStatus.${issue.targetStatus}`),
        count: issue.count,
      });
    case 'VENUE_COUNTRY_HAS_PRICED_STANDS':
      return tContent('transitions.VENUE_COUNTRY_HAS_PRICED_STANDS', {
        from: translateCountry(issue.fromCountry, tContent),
        to: translateCountry(issue.toCountry, tContent),
        count: issue.count,
      });
    case 'VENUE_COUNTRY_HAS_EVENTS':
      return tContent('transitions.VENUE_COUNTRY_HAS_EVENTS', {
        from: translateCountry(issue.fromCountry, tContent),
        to: translateCountry(issue.toCountry, tContent),
        count: issue.count,
      });
    case 'VENUE_COUNTRY_HAS_RACES':
      return tContent('transitions.VENUE_COUNTRY_HAS_RACES', {
        from: translateCountry(issue.fromCountry, tContent),
        to: translateCountry(issue.toCountry, tContent),
        count: issue.count,
      });
  }
}
