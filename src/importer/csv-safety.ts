const FORMULA_PREFIX_RE = /^(?:[\s\u200b-\u200d\u2060\u180e\ufeff]*[=+\-@|\uFF1D\uFF0B\uFF0D\uFF20\uFF5C]|[\t\r])/;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export function neutralizeCsvFormulaCell(value: string): string {
  return FORMULA_PREFIX_RE.test(value) ? `'${value}` : value;
}

export function formatCsvCell(
  value: string,
  opts: { neutralizeFormula?: boolean } = {},
): string {
  const safe = opts.neutralizeFormula ? neutralizeCsvFormulaCell(value) : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function escapeDisplaySnippet(value: string, maxLen = 160): string {
  const cleaned = value
    .replaceAll('\r\n', ' ')
    .replaceAll('\n', ' ')
    .replaceAll('\r', ' ')
    .replace(CONTROL_CHARS_RE, '')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen)}…`;
}

export type RawCsvValidationResult =
  | { ok: true; text: string; rowCount: number }
  | { ok: false; error: 'FILE_TOO_LARGE' | 'INVALID_UTF8' | 'BINARY_FILE' | 'EMPTY_FILE' | 'TOO_MANY_ROWS' };

function countLogicalCsvRows(text: string): number {
  let inQuotes = false;
  let count = 0;
  let hasContent = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      hasContent = true;
    } else if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (hasContent) {
        count++;
        hasContent = false;
      }
    } else if (ch !== ' ' && ch !== '\t') {
      hasContent = true;
    }
  }
  if (hasContent) count++;
  return count;
}

export function validateRawCsvBytes(
  bytes: Uint8Array,
  opts: { maxBytes: number; maxRows: number },
): RawCsvValidationResult {
  if (bytes.byteLength === 0) {
    return { ok: false, error: 'EMPTY_FILE' };
  }
  if (bytes.byteLength > opts.maxBytes) {
    return { ok: false, error: 'FILE_TOO_LARGE' };
  }
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: 'INVALID_UTF8' };
  }
  if (decoded.includes('\u0000')) {
    return { ok: false, error: 'BINARY_FILE' };
  }
  for (let i = 0; i < decoded.length; i++) {
    const code = decoded.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      return { ok: false, error: 'BINARY_FILE' };
    }
  }
  const normalized = decoded.normalize('NFC');
  const trimmed = normalized.startsWith('\uFEFF') ? normalized.slice(1) : normalized;
  if (trimmed.trim().length === 0) {
    return { ok: false, error: 'EMPTY_FILE' };
  }
  const totalLines = countLogicalCsvRows(trimmed);
  const dataRows = Math.max(0, totalLines - 1);
  if (dataRows > opts.maxRows) {
    return { ok: false, error: 'TOO_MANY_ROWS' };
  }
  return { ok: true, text: normalized, rowCount: dataRows };
}
