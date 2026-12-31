import { describe, expect, it } from 'vitest';
import {
  escapeDisplaySnippet,
  formatCsvCell,
  neutralizeCsvFormulaCell,
  validateRawCsvBytes,
} from './csv-safety';

describe('csv safety utilities', () => {
  it('neutralizes formula prefixes =, +, -, @, tab, CR, fullwidth chars, and DDE pipe', () => {
    expect(neutralizeCsvFormulaCell('=CMD("calc")')).toBe("'=CMD(\"calc\")");
    expect(neutralizeCsvFormulaCell('+1+1')).toBe("'+1+1");
    expect(neutralizeCsvFormulaCell('-1+1')).toBe("'-1+1");
    expect(neutralizeCsvFormulaCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(neutralizeCsvFormulaCell('\t=1')).toBe("'\t=1");
    expect(neutralizeCsvFormulaCell('\r=1')).toBe("'\r=1");
    expect(neutralizeCsvFormulaCell('  =1')).toBe("'  =1");
    expect(neutralizeCsvFormulaCell('\n=1')).toBe("'\n=1");
    for (const v of ['\u00A0=1+1', '\u3000=1+1', '\u200b=1+1', '＝1+1', '＋1+1', '－1+1', '＠SUM(1+1)', '|calc!A0', '｜calc!A0', '  |calc']) {
      expect(neutralizeCsvFormulaCell(v).startsWith("'"), JSON.stringify(v)).toBe(true);
    }
    expect(neutralizeCsvFormulaCell('Tokyo Racecourse')).toBe('Tokyo Racecourse');
    expect(neutralizeCsvFormulaCell('42')).toBe('42');
  });

  it('quotes CSV cells with commas, quotes, newlines and neutralizes formulas on export', () => {
    expect(formatCsvCell('=1+1', { neutralizeFormula: true })).toBe("'=1+1");
    expect(formatCsvCell('Hello, "world"', { neutralizeFormula: true })).toBe('"Hello, ""world"""');
    expect(formatCsvCell('Line1\nLine2', { neutralizeFormula: true })).toBe('"Line1\nLine2"');
    expect(formatCsvCell('=a,b', { neutralizeFormula: true })).toBe('"\'=a,b"');
  });

  it('escapes display snippets safely without HTML execution or control bytes', () => {
    expect(escapeDisplaySnippet('bad\u0000cell\r\n<script>alert(1)</script>')).toBe(
      'badcell <script>alert(1)</script>',
    );
    expect(escapeDisplaySnippet('a'.repeat(300), 40)).toHaveLength(41);
  });
});

describe('raw CSV byte validation', () => {
  it('rejects oversized, binary, NUL-containing, invalid UTF-8, and over-limit row files', () => {
    const tooBig = new Uint8Array(100);
    expect(validateRawCsvBytes(tooBig, { maxBytes: 50, maxRows: 10 })).toEqual({
      ok: false,
      error: 'FILE_TOO_LARGE',
    });

    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(validateRawCsvBytes(pngHeader, { maxBytes: 1024, maxRows: 10 })).toEqual({
      ok: false,
      error: 'INVALID_UTF8',
    });

    const withNul = new TextEncoder().encode('slug,name\nfoo,bar\u0000baz');
    expect(validateRawCsvBytes(withNul, { maxBytes: 1024, maxRows: 10 })).toEqual({
      ok: false,
      error: 'BINARY_FILE',
    });

    const withBell = new TextEncoder().encode('a,b\n1,\u0007');
    expect(validateRawCsvBytes(withBell, { maxBytes: 1024, maxRows: 10 })).toEqual({
      ok: false,
      error: 'BINARY_FILE',
    });

    const quotedNewline = new TextEncoder().encode('name,note\n"Alice","line1\nline2"\n"Bob","ok"');
    const qnRes = validateRawCsvBytes(quotedNewline, { maxBytes: 500, maxRows: 2 });
    expect(qnRes.ok).toBe(true);
    if (qnRes.ok) expect(qnRes.rowCount).toBe(2);

    const bomCrlf = new TextEncoder().encode('\uFEFFslug,name\r\n"tokyo,jp","カ\u3099"\r\nsecond,"a\r\nb"');
    const okRes = validateRawCsvBytes(bomCrlf, { maxBytes: 1024, maxRows: 10 });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.text).toContain('ガ');
    }

    const tooManyRows = new TextEncoder().encode('slug\na\nb\nc\nd\n');
    expect(validateRawCsvBytes(tooManyRows, { maxBytes: 1024, maxRows: 2 })).toEqual({
      ok: false,
      error: 'TOO_MANY_ROWS',
    });
  });
});
