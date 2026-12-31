import {
  ImporterValidationError,
  type FieldIssue,
  type ImporterIssue,
  type RetireBlock,
} from './errors';

export function formatFieldIssueVi(issue: FieldIssue, field?: string): string {
  const prefix = field ? `${field} ` : '';
  switch (issue.code) {
    case 'SLUG_FORMAT': return `${prefix}chỉ gồm chữ thường ASCII, số và gạch nối`;
    case 'NUL_CHAR': return `${prefix}không được chứa ký tự NUL`;
    case 'REQUIRED': return `${prefix}không được để trống`;
    case 'INVALID_URL': return `${prefix}phải là URL http:// hoặc https:// hợp lệ`;
    case 'INVALID_DATE': return `${prefix}phải có dạng YYYY-MM-DD hợp lệ`;
    case 'INVALID_OPTIONAL_DATE': return `${prefix}phải trống hoặc có dạng YYYY-MM-DD hợp lệ`;
    case 'INVALID_TIMEZONE': return `${prefix}múi giờ không hợp lệ`;
    case 'INVALID_BOOL': return `${prefix}chỉ nhận true hoặc false`;
    case 'INVALID_NUMBER': return `${prefix}phải là số hợp lệ`;
    case 'NUMBER_OUT_OF_RANGE': return `${prefix}phải nằm trong [${issue.min}, ${issue.max}]`;
    case 'INVALID_INTEGER': return `${prefix}phải là số nguyên`;
    case 'INTEGER_OUT_OF_RANGE': return `${prefix}phải nằm trong [${issue.min}, ${issue.max}]`;
    case 'INVALID_OPTIONAL_POSITIVE_INT': return `${prefix}phải trống hoặc là số nguyên dương [1, ${issue.max}]`;
    case 'INVALID_TIME': return `${prefix}phải trống hoặc có dạng HH:MM`;
    case 'EMPTY_LIST': return `${prefix}không được để trống (${issue.allowed})`;
    case 'INVALID_LIST_VALUE': return `${prefix}chứa giá trị không hợp lệ "${issue.value}" (${issue.allowed})`;
    case 'DUPLICATE_LIST_VALUE': return `${prefix}bị trùng "${issue.value}"`;
    case 'INVALID_OPTION': return `${prefix}phải là một trong: ${issue.allowed}`;
    case 'OBSTACLE_SURFACE_MISMATCH': return `${prefix}phải bằng true khi và chỉ khi surface là jump`;
    case 'INVALID_HEX_COLOR': return `${prefix}phải có dạng #RRGGBB`;
    case 'WINS_EXCEEDS_STARTS': return `${prefix}không được lớn hơn starts`;
    case 'RECORD_DATE_REQUIRED_WHEN_ACTIVE': return `${prefix}bắt buộc khi active=true`;
    case 'INVALID_HORSE_SLUGS': return `${prefix}chứa địa chỉ trang ngựa không hợp lệ`;
    case 'EVENT_DATE_YEAR_MISMATCH': return `${prefix}năm của on_date phải khớp với year`;
    case 'ANCHOR_RULE_MISMATCH': return `${prefix}bắt buộc khi date_rule=offset-from-anchor và phải trống ở các quy tắc khác`;
    case 'ANCHOR_SELF_REFERENCE': return `${prefix}"${issue.slug}" không được tự trỏ về chính nó`;
    case 'HORSE_SLUGS_NOT_FOUND': return `${prefix}không tồn tại: ${issue.missing}`;
    case 'INVALID_VALUE': return `${prefix}${issue.rawMessage ?? 'giá trị không hợp lệ'}`;
  }
}

export function formatImporterIssueVi(issue: ImporterIssue): string {
  switch (issue.code) {
    case 'EMPTY_FILE': return 'Tệp CSV trống.';
    case 'NO_DATA_ROWS': return `${issue.file}: tệp không có dòng dữ liệu nào`;
    case 'FILE_TOO_LARGE': return `Tệp vượt quá giới hạn ${issue.maxMb} MB.`;
    case 'INVALID_UTF8': return `${issue.file ? `${issue.file}: ` : ''}lỗi giải mã UTF-8${issue.detail ? ` (${issue.detail})` : ''}`;
    case 'BINARY_FILE': return 'Tệp chứa ký tự nhị phân hoặc ký tự điều khiển.';
    case 'TOO_MANY_ROWS': return `Tệp vượt quá ${issue.maxRows} dòng.`;
    case 'CSV_UNCLOSED_QUOTE': return `${issue.file} dòng ${issue.line}: lỗi cú pháp CSV (dấu ngoặc kép chưa đóng)`;
    case 'CSV_SYNTAX': return `${issue.file}${issue.line !== null ? ` dòng ${issue.line}` : ''}: lỗi cú pháp CSV${issue.detail ? ` (${issue.detail})` : ''}`;
    case 'CSV_LINE_COUNT_MISMATCH': return `${issue.file}: không khớp số bản ghi khi tính số dòng (${issue.scanned} != ${issue.parsed})`;
    case 'HEADER_EMPTY': return `${issue.file} dòng ${issue.line}: tên cột thứ ${issue.colIndex} đang trống`;
    case 'HEADER_DUPLICATE': return `${issue.file} dòng ${issue.line}: cột trùng lặp "${issue.column}"`;
    case 'HEADER_MISSING': return `${issue.file} dòng ${issue.line}: thiếu cột bắt buộc "${issue.column}"`;
    case 'HEADER_UNKNOWN': return `${issue.file} dòng ${issue.line}: cột không hợp lệ "${issue.column}"`;
    case 'ROW_COLUMN_COUNT': return `${issue.file} dòng ${issue.line}: số cột không khớp (có ${issue.found}, cần ${issue.expected})`;
    case 'FIELD_VALIDATION': return `${issue.file} dòng ${issue.line}: ${formatFieldIssueVi(issue.fieldIssue, issue.column ?? undefined)}`;
    case 'SEASON_YEAR_MISMATCH': return `${issue.file} dòng ${issue.line}: on_date "${issue.onDate}" không thuộc mùa ${issue.season}`;
    case 'DUPLICATE_KEY': {
      const ref = issue.firstFile ? `${issue.firstFile} dòng ${issue.firstLine}` : `dòng ${issue.firstLine}`;
      return `${issue.file} dòng ${issue.line}: trùng sự kiện / khoá "${issue.key}" (đã gặp ở ${ref})`;
    }
    case 'VENUE_NOT_FOUND': return `${issue.file} dòng ${issue.line}: venue_slug "${issue.venueSlug}" không tồn tại`;
    case 'VENUE_INACTIVE': return `${issue.file} dòng ${issue.line}: venue_slug "${issue.venueSlug}" đang ${issue.status}`;
    case 'VENUE_DISCIPLINE_MISMATCH': return `${issue.file} dòng ${issue.line}: venue_slug "${issue.venueSlug}" có hình thức ${issue.actual}, cần ${issue.expected}`;
    case 'VENUE_COUNTRY_MISMATCH': return `${issue.file} dòng ${issue.line}: trường đua "${issue.venueSlug}" thuộc ${issue.actual}, cần ${issue.expected}`;
    case 'HORSE_NOT_FOUND': return `${issue.file} dòng ${issue.line}: horse_slug "${issue.horseSlug}" không tồn tại`;
    case 'JOCKEY_NOT_FOUND': return `${issue.file} dòng ${issue.line}: jockey_slug "${issue.jockeySlug}" không tồn tại`;
    case 'RACE_SERIES_NOT_FOUND': return `${issue.file} dòng ${issue.line}: slug giải "${issue.slug}" không tồn tại`;
    case 'ANCHOR_SERIES_NOT_FOUND': return `${issue.file} dòng ${issue.line}: anchor_slug "${issue.anchorSlug}" không tồn tại`;
    case 'DUPLICATE_FEATURED_RANK': return `${issue.file} dòng ${issue.line}: trùng featured_rank "${issue.rank}" (đã gặp ở dòng ${issue.firstLine})`;
    case 'FEATURED_RANK_TAKEN': return `${issue.file} dòng ${issue.line}: featured_rank "${issue.rank}" đã dùng cho giải "${issue.existingSlug}"`;
    case 'ANCHOR_TARGET_RETIRED': return `${issue.file}: không thể gỡ quy tắc của "${issue.slug}" vì vẫn còn giải khác neo lịch vào nó`;
    case 'ANCHOR_CYCLE': return `${issue.file}: phát hiện vòng neo lịch (anchor_slug): ${issue.cycle}`;
    case 'EVENT_RENAME_DETECTED': return `${issue.file} dòng ${issue.line}: phát hiện đổi title_en sự kiện (${issue.venueSlug}, ${issue.year}) từ "${issue.oldTitle}" sang "${issue.newTitle}"`;
    case 'VENUE_HAS_FUTURE_OPEN_DAYS': return `${issue.file} dòng ${issue.line}: không thể chuyển "${issue.venueSlug}" sang ${issue.targetStatus} khi còn ${issue.count} ngày đua on_sale hoặc closed trong tương lai`;
    case 'VENUE_COUNTRY_HAS_PRICED_STANDS': return `${issue.file} dòng ${issue.line}: không thể đổi country của "${issue.venueSlug}" từ ${issue.fromCountry} sang ${issue.toCountry} khi đã có ${issue.count} mức giá khán đài`;
    case 'VENUE_COUNTRY_HAS_EVENTS': return `${issue.file} dòng ${issue.line}: không thể đổi country của "${issue.venueSlug}" từ ${issue.fromCountry} sang ${issue.toCountry} khi đã có ${issue.count} sự kiện`;
    case 'VENUE_COUNTRY_HAS_RACES': return `${issue.file} dòng ${issue.line}: không thể đổi country của "${issue.venueSlug}" từ ${issue.fromCountry} sang ${issue.toCountry} khi đã có ${issue.count} giải đua`;
    case 'RACE_DAY_HAS_ORDERS': return `${issue.file} dòng ${issue.line}: không thể đổi ngày hoặc trường đua của giải "${issue.raceSlug}" vì ngày đua ${issue.daySlug} đã có vé, đơn hàng hoặc ghế đang giữ`;
    case 'RACE_DAY_OVER': return `${issue.file} dòng ${issue.line}: không thể đổi ngày hoặc trường đua của giải "${issue.raceSlug}" vì ngày đua ${issue.daySlug} đã qua hoặc đã kết thúc`;
    case 'MISSING_ROWS_ABORTED': return `${issue.file}: có dòng bị thiếu so với dữ liệu hiện tại`;
  }
}

export function formatRetireBlockVi(block: RetireBlock): string {
  switch (block.code) {
    case 'RETIRE_MAX_EXCEEDED':
      return `${block.file}: định gỡ ${block.retireCount}/${block.existingCount} dòng, vượt quá --max-retire ${block.maxRetire}`;
    case 'RETIRE_SAFETY_THRESHOLD':
      return `${block.file}: định gỡ ${block.retireCount}/${block.existingCount} dòng (${block.percent}%), vượt ngưỡng an toàn (quá 10 dòng và quá 5%); dùng --max-retire ${block.retireCount} nếu cố ý`;
    case 'RETIRE_ADMIN_PROTECTED':
      return `${block.file} [${block.key}] đã được quản trị viên sửa hoặc thêm; bật ghi đè chỉnh sửa quản trị nếu muốn gỡ`;
    case 'RETIRE_MAIN_RACE_REFERENCED':
      return `${block.file} [${block.key}] là giải chính của ngày ${block.raceDaySlug} đang được tham chiếu bởi ${block.referencedBy.join(', ')}`;
    case 'RETIRE_RACE_DAY_OVER':
      return `${block.file} [${block.key}] thuộc ngày đua ${block.raceDaySlug} đã qua, đã kết thúc hoặc đã huỷ nên phải giữ lại`;
    case 'RETIRE_REFERENCED':
      return `${block.file} [${block.key}] (${block.table}) đang được tham chiếu bởi ${block.referencedBy.join(', ')}`;
  }
}

export function throwImporterIssues(issues: readonly ImporterIssue[]): never {
  throw new ImporterValidationError(issues, issues.map(formatImporterIssueVi).join('\n'));
}
