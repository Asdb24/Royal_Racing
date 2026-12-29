import type { FieldIssue, VenueTransitionIssue } from '@/modules/admin';

export type AdminTranslator = (key: string, values?: Record<string, string | number>) => string;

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
    case 'EMPTY_LIST': return tContent('validation.EMPTY_LIST', { allowed: issue.allowed });
    case 'INVALID_LIST_VALUE': return tContent('validation.INVALID_LIST_VALUE', { value: issue.value, allowed: issue.allowed });
    case 'DUPLICATE_LIST_VALUE': return tContent('validation.DUPLICATE_LIST_VALUE', { value: issue.value });
    case 'INVALID_OPTION': return tContent('validation.INVALID_OPTION', { allowed: issue.allowed });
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
    case 'VENUE_HAS_FUTURE_ON_SALE_DAYS':
      return tContent('transitions.VENUE_HAS_FUTURE_ON_SALE_DAYS', {
        status: tContent(`options.venueStatus.${issue.targetStatus}`),
        count: issue.count,
      });
    case 'VENUE_COUNTRY_HAS_PRICED_STANDS':
      return tContent('transitions.VENUE_COUNTRY_HAS_PRICED_STANDS', {
        from: issue.fromCountry,
        to: issue.toCountry,
        count: issue.count,
      });
  }
}
