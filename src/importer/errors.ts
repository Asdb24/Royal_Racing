export type FieldIssue =
  | { code: 'SLUG_FORMAT' }
  | { code: 'NUL_CHAR' }
  | { code: 'REQUIRED' }
  | { code: 'INVALID_URL' }
  | { code: 'INVALID_DATE' }
  | { code: 'INVALID_OPTIONAL_DATE' }
  | { code: 'INVALID_TIMEZONE' }
  | { code: 'INVALID_BOOL' }
  | { code: 'INVALID_NUMBER' }
  | { code: 'NUMBER_OUT_OF_RANGE'; min: number; max: number }
  | { code: 'INVALID_INTEGER' }
  | { code: 'INTEGER_OUT_OF_RANGE'; min: number; max: number }
  | { code: 'INVALID_OPTIONAL_POSITIVE_INT'; max: number }
  | { code: 'INVALID_TIME' }
  | { code: 'EMPTY_LIST'; allowed: string }
  | { code: 'INVALID_LIST_VALUE'; value: string; allowed: string }
  | { code: 'DUPLICATE_LIST_VALUE'; value: string }
  | { code: 'INVALID_OPTION'; allowed: string }
  | { code: 'OBSTACLE_SURFACE_MISMATCH' }
  | { code: 'INVALID_HEX_COLOR' }
  | { code: 'WINS_EXCEEDS_STARTS' }
  | { code: 'RECORD_DATE_REQUIRED_WHEN_ACTIVE' }
  | { code: 'INVALID_HORSE_SLUGS' }
  | { code: 'EVENT_DATE_YEAR_MISMATCH' }
  | { code: 'ANCHOR_RULE_MISMATCH' }
  | { code: 'ANCHOR_SELF_REFERENCE'; slug: string }
  | { code: 'HORSE_SLUGS_NOT_FOUND'; missing: string }
  | { code: 'INVALID_VALUE'; rawMessage?: string };

export type VenueTransitionIssue =
  | {
      code: 'VENUE_HAS_FUTURE_OPEN_DAYS';
      venueSlug: string;
      targetStatus: 'closed' | 'suspended';
      count: number;
    }
  | {
      code: 'VENUE_COUNTRY_HAS_PRICED_STANDS';
      venueSlug: string;
      fromCountry: string;
      toCountry: string;
      count: number;
    }
  | {
      code: 'VENUE_COUNTRY_HAS_EVENTS';
      venueSlug: string;
      fromCountry: string;
      toCountry: string;
      count: number;
    }
  | {
      code: 'VENUE_COUNTRY_HAS_RACES';
      venueSlug: string;
      fromCountry: string;
      toCountry: string;
      count: number;
    };

export type ImporterIssue =
  | { code: 'EMPTY_FILE' }
  | { code: 'NO_DATA_ROWS'; file: string }
  | { code: 'FILE_TOO_LARGE'; maxMb: number }
  | { code: 'INVALID_UTF8'; file?: string; detail?: string }
  | { code: 'BINARY_FILE' }
  | { code: 'TOO_MANY_ROWS'; maxRows: number }
  | { code: 'CSV_UNCLOSED_QUOTE'; file: string; line: number }
  | { code: 'CSV_SYNTAX'; file: string; line: number | null; detail?: string }
  | { code: 'CSV_LINE_COUNT_MISMATCH'; file: string; scanned: number; parsed: number }
  | { code: 'HEADER_EMPTY'; file: string; line: number; colIndex: number }
  | { code: 'HEADER_DUPLICATE'; file: string; line: number; column: string }
  | { code: 'HEADER_MISSING'; file: string; line: number; column: string }
  | { code: 'HEADER_UNKNOWN'; file: string; line: number; column: string }
  | { code: 'ROW_COLUMN_COUNT'; file: string; line: number; found: number; expected: number }
  | {
      code: 'FIELD_VALIDATION';
      file: string;
      line: number;
      column: string | null;
      fieldIssue: FieldIssue;
      snippet?: string;
    }
  | { code: 'SEASON_YEAR_MISMATCH'; file: string; line: number; onDate: string; season: number }
  | { code: 'DUPLICATE_KEY'; file: string; line: number; key: string; firstLine: number; firstFile?: string }
  | { code: 'VENUE_NOT_FOUND'; file: string; line: number; venueSlug: string }
  | { code: 'VENUE_INACTIVE'; file: string; line: number; venueSlug: string; status: string }
  | { code: 'VENUE_DISCIPLINE_MISMATCH'; file: string; line: number; venueSlug: string; actual: string; expected: string }
  | { code: 'VENUE_COUNTRY_MISMATCH'; file: string; line: number; venueSlug: string; actual: string; expected: string }
  | { code: 'HORSE_NOT_FOUND'; file: string; line: number; horseSlug: string }
  | { code: 'JOCKEY_NOT_FOUND'; file: string; line: number; jockeySlug: string }
  | { code: 'RACE_SERIES_NOT_FOUND'; file: string; line: number; slug: string }
  | { code: 'ANCHOR_SERIES_NOT_FOUND'; file: string; line: number; anchorSlug: string }
  | { code: 'DUPLICATE_FEATURED_RANK'; file: string; line: number; rank: number; firstLine: number }
  | { code: 'FEATURED_RANK_TAKEN'; file: string; line: number; rank: number; existingSlug: string }
  | { code: 'ANCHOR_TARGET_RETIRED'; file: string; slug: string }
  | { code: 'ANCHOR_CYCLE'; file: string; cycle: string }
  | { code: 'EVENT_RENAME_DETECTED'; file: string; line: number; venueSlug: string; year: number; oldTitle: string; newTitle: string }
  | { code: 'VENUE_HAS_FUTURE_OPEN_DAYS'; file: string; line: number; venueSlug: string; targetStatus: 'closed' | 'suspended'; count: number }
  | { code: 'VENUE_COUNTRY_HAS_PRICED_STANDS'; file: string; line: number; venueSlug: string; fromCountry: string; toCountry: string; count: number }
  | { code: 'VENUE_COUNTRY_HAS_EVENTS'; file: string; line: number; venueSlug: string; fromCountry: string; toCountry: string; count: number }
  | { code: 'VENUE_COUNTRY_HAS_RACES'; file: string; line: number; venueSlug: string; fromCountry: string; toCountry: string; count: number }
  | { code: 'RACE_DAY_HAS_ORDERS'; file: string; line: number; raceSlug: string; daySlug: string }
  | { code: 'RACE_DAY_OVER'; file: string; line: number; raceSlug: string; daySlug: string }
  | { code: 'MISSING_ROWS_ABORTED'; file: string };

export type RetireBlock =
  | {
      code: 'RETIRE_MAX_EXCEEDED';
      file: string;
      key: string;
      table: string;
      referencedBy: string[];
      retireCount: number;
      existingCount: number;
      maxRetire: number;
    }
  | {
      code: 'RETIRE_SAFETY_THRESHOLD';
      file: string;
      key: string;
      table: string;
      referencedBy: string[];
      retireCount: number;
      existingCount: number;
      percent: string;
    }
  | {
      code: 'RETIRE_ADMIN_PROTECTED';
      file: string;
      key: string;
      table: string;
      referencedBy: string[];
    }
  | {
      code: 'RETIRE_MAIN_RACE_REFERENCED';
      file: string;
      key: string;
      table: string;
      referencedBy: string[];
      raceDaySlug: string;
    }
  | {
      code: 'RETIRE_RACE_DAY_OVER';
      file: string;
      key: string;
      table: string;
      referencedBy: string[];
      raceDaySlug: string;
    }
  | {
      code: 'RETIRE_REFERENCED';
      file: string;
      key: string;
      table: string;
      referencedBy: string[];
    };

export class ImporterValidationError extends Error {
  readonly issues: readonly ImporterIssue[];

  constructor(issues: readonly ImporterIssue[], message: string) {
    super(message);
    this.name = 'ImporterValidationError';
    this.issues = issues;
  }
}
