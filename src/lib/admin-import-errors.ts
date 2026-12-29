import type { CommitCsvImportError, ImporterIssue, RetireBlock } from '@/modules/admin';
import { formatFieldIssue, type AdminTranslator } from './admin-content-errors';

export interface FormattedImporterIssue {
  line: number | null;
  column: string | null;
  message: string;
  fixHint: string;
  snippet?: string;
}

function fixHintCategory(code: ImporterIssue['code']): string {
  switch (code) {
    case 'EMPTY_FILE':
    case 'NO_DATA_ROWS': return 'EMPTY_FILE';
    case 'FILE_TOO_LARGE': return 'FILE_TOO_LARGE';
    case 'INVALID_UTF8': return 'INVALID_UTF8';
    case 'BINARY_FILE': return 'BINARY_FILE';
    case 'TOO_MANY_ROWS': return 'TOO_MANY_ROWS';
    case 'CSV_UNCLOSED_QUOTE':
    case 'CSV_SYNTAX':
    case 'CSV_LINE_COUNT_MISMATCH': return 'CSV_SYNTAX';
    case 'HEADER_EMPTY':
    case 'HEADER_DUPLICATE':
    case 'HEADER_MISSING':
    case 'HEADER_UNKNOWN': return 'HEADER_ERROR';
    case 'ROW_COLUMN_COUNT':
    case 'FIELD_VALIDATION':
    case 'SEASON_YEAR_MISMATCH': return 'ROW_VALIDATION';
    case 'DUPLICATE_KEY':
    case 'DUPLICATE_FEATURED_RANK':
    case 'FEATURED_RANK_TAKEN': return 'DUPLICATE_KEY';
    default: return 'REF_ERROR';
  }
}

function issueLineAndColumn(issue: ImporterIssue): { line: number | null; column: string | null; snippet?: string } {
  const line = 'line' in issue ? issue.line : null;
  if (issue.code === 'FIELD_VALIDATION') return { line, column: issue.column, snippet: issue.snippet };
  if (issue.code === 'HEADER_DUPLICATE' || issue.code === 'HEADER_MISSING' || issue.code === 'HEADER_UNKNOWN') {
    return { line, column: issue.column };
  }
  if (issue.code === 'SEASON_YEAR_MISMATCH') return { line, column: 'on_date' };
  return { line, column: null };
}

function issueMessageFileAndHeader(issue: ImporterIssue, tImport: AdminTranslator): string | null {
  switch (issue.code) {
    case 'EMPTY_FILE': return tImport('issues.EMPTY_FILE');
    case 'NO_DATA_ROWS': return tImport('issues.NO_DATA_ROWS', { file: issue.file });
    case 'FILE_TOO_LARGE': return tImport('issues.FILE_TOO_LARGE', { maxMb: issue.maxMb });
    case 'INVALID_UTF8': return tImport('issues.INVALID_UTF8');
    case 'BINARY_FILE': return tImport('issues.BINARY_FILE');
    case 'TOO_MANY_ROWS': return tImport('issues.TOO_MANY_ROWS', { maxRows: issue.maxRows });
    case 'CSV_UNCLOSED_QUOTE': return tImport('issues.CSV_UNCLOSED_QUOTE');
    case 'CSV_SYNTAX': return tImport('issues.CSV_SYNTAX');
    case 'CSV_LINE_COUNT_MISMATCH': return tImport('issues.CSV_LINE_COUNT_MISMATCH', { scanned: issue.scanned, parsed: issue.parsed });
    case 'HEADER_EMPTY': return tImport('issues.HEADER_EMPTY', { colIndex: issue.colIndex });
    case 'HEADER_DUPLICATE': return tImport('issues.HEADER_DUPLICATE', { column: issue.column });
    case 'HEADER_MISSING': return tImport('issues.HEADER_MISSING', { column: issue.column });
    case 'HEADER_UNKNOWN': return tImport('issues.HEADER_UNKNOWN', { column: issue.column });
    case 'ROW_COLUMN_COUNT': return tImport('issues.ROW_COLUMN_COUNT', { found: issue.found, expected: issue.expected });
    case 'SEASON_YEAR_MISMATCH': return tImport('issues.SEASON_YEAR_MISMATCH', { onDate: issue.onDate, season: issue.season });
    case 'DUPLICATE_KEY': return tImport('issues.DUPLICATE_KEY', { key: issue.key, firstLine: issue.firstLine });
    case 'MISSING_ROWS_ABORTED': return tImport('issues.MISSING_ROWS_ABORTED', { file: issue.file });
    default: return null;
  }
}

function translateVenueStatus(status: string, tContent: AdminTranslator): string {
  if (status === 'active' || status === 'seasonal' || status === 'closed' || status === 'suspended') {
    return tContent(`options.venueStatus.${status}`);
  }
  return status;
}

function issueMessageRefs(issue: ImporterIssue, tImport: AdminTranslator, tContent: AdminTranslator): string {
  switch (issue.code) {
    case 'FIELD_VALIDATION': return formatFieldIssue(issue.fieldIssue, tContent);
    case 'VENUE_NOT_FOUND': return tImport('issues.VENUE_NOT_FOUND', { venueSlug: issue.venueSlug });
    case 'VENUE_INACTIVE': return tImport('issues.VENUE_INACTIVE', { venueSlug: issue.venueSlug, status: translateVenueStatus(issue.status, tContent) });
    case 'VENUE_DISCIPLINE_MISMATCH': return tImport('issues.VENUE_DISCIPLINE_MISMATCH', { venueSlug: issue.venueSlug, actual: issue.actual, expected: issue.expected });
    case 'VENUE_COUNTRY_MISMATCH': return tImport('issues.VENUE_COUNTRY_MISMATCH', { venueSlug: issue.venueSlug, actual: issue.actual, expected: issue.expected });
    case 'HORSE_NOT_FOUND': return tImport('issues.HORSE_NOT_FOUND', { horseSlug: issue.horseSlug });
    case 'JOCKEY_NOT_FOUND': return tImport('issues.JOCKEY_NOT_FOUND', { jockeySlug: issue.jockeySlug });
    case 'RACE_SERIES_NOT_FOUND': return tImport('issues.RACE_SERIES_NOT_FOUND', { slug: issue.slug });
    case 'ANCHOR_SERIES_NOT_FOUND': return tImport('issues.ANCHOR_SERIES_NOT_FOUND', { anchorSlug: issue.anchorSlug });
    case 'DUPLICATE_FEATURED_RANK': return tImport('issues.DUPLICATE_FEATURED_RANK', { rank: issue.rank, firstLine: issue.firstLine });
    case 'FEATURED_RANK_TAKEN': return tImport('issues.FEATURED_RANK_TAKEN', { rank: issue.rank, existingSlug: issue.existingSlug });
    case 'ANCHOR_TARGET_RETIRED': return tImport('issues.ANCHOR_TARGET_RETIRED', { slug: issue.slug });
    case 'ANCHOR_CYCLE': return tImport('issues.ANCHOR_CYCLE', { cycle: issue.cycle });
    case 'EVENT_RENAME_DETECTED': return tImport('issues.EVENT_RENAME_DETECTED', { venueSlug: issue.venueSlug, year: issue.year, oldTitle: issue.oldTitle, newTitle: issue.newTitle });
    case 'VENUE_HAS_FUTURE_ON_SALE_DAYS': return tImport('issues.VENUE_HAS_FUTURE_ON_SALE_DAYS', { venueSlug: issue.venueSlug, status: translateVenueStatus(issue.targetStatus, tContent), count: issue.count });
    case 'VENUE_COUNTRY_HAS_PRICED_STANDS': return tImport('issues.VENUE_COUNTRY_HAS_PRICED_STANDS', { venueSlug: issue.venueSlug, from: issue.fromCountry, to: issue.toCountry, count: issue.count });
    case 'RACE_DAY_HAS_ORDERS': return tImport('issues.RACE_DAY_HAS_ORDERS', { raceSlug: issue.raceSlug, daySlug: issue.daySlug });
    default: return tImport('issues.CSV_SYNTAX');
  }
}

export function formatImporterIssue(
  issue: ImporterIssue,
  tImport: AdminTranslator,
  tContent: AdminTranslator,
): FormattedImporterIssue {
  const loc = issueLineAndColumn(issue);
  const message = issueMessageFileAndHeader(issue, tImport) ?? issueMessageRefs(issue, tImport, tContent);
  return {
    line: loc.line,
    column: loc.column,
    message,
    fixHint: tImport(`fixHints.${fixHintCategory(issue.code)}`),
    snippet: loc.snippet,
  };
}

export function formatRetireBlock(block: RetireBlock, tImport: AdminTranslator): string {
  switch (block.code) {
    case 'RETIRE_MAX_EXCEEDED':
      return tImport('retireBlocks.RETIRE_MAX_EXCEEDED', {
        file: block.file, retireCount: block.retireCount, existingCount: block.existingCount, maxRetire: block.maxRetire,
      });
    case 'RETIRE_SAFETY_THRESHOLD':
      return tImport('retireBlocks.RETIRE_SAFETY_THRESHOLD', {
        file: block.file, retireCount: block.retireCount, existingCount: block.existingCount, percent: block.percent,
      });
    case 'RETIRE_ADMIN_PROTECTED':
      return tImport('retireBlocks.RETIRE_ADMIN_PROTECTED', { file: block.file, key: block.key });
    case 'RETIRE_MAIN_RACE_REFERENCED':
      return tImport('retireBlocks.RETIRE_MAIN_RACE_REFERENCED', {
        file: block.file, key: block.key, raceDaySlug: block.raceDaySlug, refs: block.referencedBy.join(', '),
      });
    case 'RETIRE_REFERENCED':
      return tImport('retireBlocks.RETIRE_REFERENCED', {
        file: block.file, key: block.key, table: block.table, refs: block.referencedBy.join(', '),
      });
  }
}

export function formatCommitError(
  error: CommitCsvImportError,
  tShared: AdminTranslator,
  tImport: AdminTranslator,
  tContent: AdminTranslator,
): { message: string; fieldErrors?: Record<string, string> } {
  if (error === 'UNAUTHENTICATED') return { message: tShared('unauthenticated') };
  if (error === 'FORBIDDEN') return { message: tShared('unauthorized') };
  if (typeof error === 'string') return { message: tImport(`errors.${error}`) };
  if (error.code === 'RETIRE_CONFIRM_MISMATCH') {
    const message = tImport('errors.RETIRE_CONFIRM_MISMATCH', { count: error.expectedCount });
    return { message, fieldErrors: { 'import-retire-confirm': message } };
  }
  if (error.code === 'RETIRE_BLOCKED') {
    return { message: tImport('errors.RETIRE_BLOCKED', { count: error.blocked.length }) };
  }
  if (error.code === 'ADMIN_CONFLICT') {
    return { message: tImport('errors.ADMIN_CONFLICT', { count: error.conflicts.length }) };
  }
  const first = error.issues[0];
  if (!first) return { message: tShared('genericError') };
  return { message: formatImporterIssue(first, tImport, tContent).message };
}
