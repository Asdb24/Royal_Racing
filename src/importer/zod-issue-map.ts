import type { z } from 'zod';
import type { FieldIssue } from './errors';

const FIELD_ISSUE_CODES = new Set<FieldIssue['code']>([
  'SLUG_FORMAT',
  'NUL_CHAR',
  'REQUIRED',
  'INVALID_URL',
  'INVALID_DATE',
  'INVALID_OPTIONAL_DATE',
  'INVALID_TIMEZONE',
  'INVALID_BOOL',
  'INVALID_NUMBER',
  'NUMBER_OUT_OF_RANGE',
  'INVALID_INTEGER',
  'INTEGER_OUT_OF_RANGE',
  'INVALID_OPTIONAL_POSITIVE_INT',
  'INVALID_TIME',
  'EMPTY_LIST',
  'INVALID_LIST_VALUE',
  'DUPLICATE_LIST_VALUE',
  'INVALID_OPTION',
  'OBSTACLE_SURFACE_MISMATCH',
  'INVALID_HEX_COLOR',
  'WINS_EXCEEDS_STARTS',
  'RECORD_DATE_REQUIRED_WHEN_ACTIVE',
  'INVALID_HORSE_SLUGS',
  'EVENT_DATE_YEAR_MISMATCH',
  'ANCHOR_RULE_MISMATCH',
  'ANCHOR_SELF_REFERENCE',
  'HORSE_SLUGS_NOT_FOUND',
  'INVALID_VALUE',
]);

function isFieldIssue(value: unknown): value is FieldIssue {
  if (typeof value !== 'object' || value === null || !('code' in value)) {
    return false;
  }
  const code = (value as { code: unknown }).code;
  return typeof code === 'string' && FIELD_ISSUE_CODES.has(code as FieldIssue['code']);
}

export function zodFieldParams(issue: FieldIssue): { params: { fieldIssue: FieldIssue } } {
  return { params: { fieldIssue: issue } };
}

export function zodIssueToFieldIssue(issue: z.core.$ZodIssue): FieldIssue {
  if (issue.code === 'custom' && issue.params && isFieldIssue(issue.params.fieldIssue)) {
    return issue.params.fieldIssue;
  }
  if (issue.code === 'invalid_format' && 'params' in issue && typeof issue.params === 'object' && issue.params !== null) {
    const candidate = (issue.params as { fieldIssue?: unknown }).fieldIssue;
    if (isFieldIssue(candidate)) return candidate;
  }
  if (issue.code === 'invalid_value') {
    const values = issue.values.map((v) => String(v));
    if (values.length === 2 && values.includes('true') && values.includes('false')) {
      return { code: 'INVALID_BOOL' };
    }
    const nonEmpty = values.filter((v) => v.length > 0);
    return { code: 'INVALID_OPTION', allowed: nonEmpty.join(', ') };
  }
  return { code: 'INVALID_VALUE', rawMessage: issue.message };
}
