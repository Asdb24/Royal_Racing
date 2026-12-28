import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readCsv, readCsvWithLines } from './csv';
import { raceRowSchema } from './rows';

describe('readCsv parsing', () => {
  it('reads Excel CSV with BOM, CRLF, and quoted commas', () => {
    const text = '\uFEFFslug,name\r\na,"Queen, Cup"\r\n';
    expect(readCsv(text, z.object({ slug: z.string(), name: z.string() }), 'x.csv')).toEqual([
      { slug: 'a', name: 'Queen, Cup' },
    ]);
  });

  it('reads quoted fields containing embedded newlines and escaped quotes', () => {
    const text = 'slug,note\r\na,"Line 1\nLine ""2"""\r\nb,"Row 3\r\ncontinued"\r\n';
    expect(readCsv(text, z.object({ slug: z.string(), note: z.string() }), 'x.csv')).toEqual([
      { slug: 'a', note: 'Line 1\nLine "2"' },
      { slug: 'b', note: 'Row 3\r\ncontinued' },
    ]);
  });

  it('collects all invalid rows with line numbers', () => {
    const schema = z.object({
      slug: z.string().regex(/^[a-z-]+$/),
      distanceM: z.coerce.number().int().positive(),
    });
    const text = 'slug,distanceM\nok-race,1600\nBAD SLUG,-1\nvalid,2000\n,abc\n';
    let message = '';
    try {
      readCsv(text, schema, 'jra-graded.csv');
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/jra-graded\.csv dòng 3/);
    expect(message).toMatch(/jra-graded\.csv dòng 5/);
    expect(message).toMatch(/distanceM/);
  });

  it('reports every bad row matching plan format (lines 2 and 4)', () => {
    const schema = z.object({
      slug: z.string().min(1),
      distanceM: z.coerce.number().int().positive(),
    });
    const text = 'slug,distanceM\na,bad\nb,1200\nc,0\n';
    expect(() => readCsv(text, schema, 'jra-graded.csv')).toThrow(/dòng 2[\s\S]*dòng 4/);
  });

  it('reports missing and extra columns without aborting early', () => {
    const schema = z.object({ slug: z.string(), name: z.string(), grade: z.string() });
    const text = 'slug,name,grade\na,One\nb,Two,G1\nc,Three,G2,extra\n';
    expect(() => readCsv(text, schema, 'test.csv')).toThrow(/dòng 2[\s\S]*dòng 4/);
  });
});

const lineRowSchema = z.object({
  slug: z.string().regex(/^[a-z-]+$/),
  note: z.string(),
  distanceM: z.coerce.number().int().positive(),
});

describe('readCsv multiline physical line numbers', () => {
  it('reports exact physical line numbers in CRLF files with multiline quoted cells', () => {
    const text =
      'slug,note,distanceM\r\n' +
      'a,"line1\r\nline2",1600\r\n' +
      'b,"line1\r\nline2",1800\r\n' +
      'c,ok,-5\r\n';
    let message = '';
    try {
      readCsv(text, lineRowSchema, 'crlf.csv');
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toBe('crlf.csv dòng 6: distanceM Too small: expected number to be >0');
  });

  it('reports exact physical line numbers in LF files with multiline quoted cells', () => {
    const text =
      'slug,note,distanceM\n' +
      'a,"line1\nline2",1600\n' +
      'b,"line1\nline2",1800\n' +
      'c,ok,-5\n';
    let message = '';
    try {
      readCsv(text, lineRowSchema, 'lf.csv');
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('lf.csv dòng 6:');
  });

  it('reports exact physical line numbers with mixed LF/CRLF endings and preserves embedded CRLF', () => {
    const validText =
      'slug,note,distanceM\r\n' +
      'a,"r1\nr2",1200\n' +
      'b,"r3\r\nr4\r\nr5",1400\r\n';
    expect(readCsvWithLines(validText, lineRowSchema, 'mixed.csv')).toEqual([
      { line: 2, data: { slug: 'a', note: 'r1\nr2', distanceM: 1200 } },
      { line: 4, data: { slug: 'b', note: 'r3\r\nr4\r\nr5', distanceM: 1400 } },
    ]);
    expect(() => readCsv(validText + 'c,ok,0\n', lineRowSchema, 'mixed.csv')).toThrow(/^mixed\.csv dòng 7:/);
  });
});

describe('readCsv BOM and unclosed quotes', () => {
  it('reports starting physical line for BOM + CRLF + skipped empty lines + multiline errors', () => {
    const text =
      '\uFEFFslug,note,distanceM\r\n' +
      '\r\n' +
      'BAD,"line1\r\nline2",1600\r\n' +
      '\r\n' +
      'ok,"only-two-cols\r\ncontinued"\r\n' +
      'c,ok,0\r\n';
    let message = '';
    try {
      readCsv(text, lineRowSchema, 'bom-crlf.csv');
    } catch (err) {
      message = (err as Error).message;
    }
    const lines = message.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^bom-crlf\.csv dòng 3:/);
    expect(lines[1]).toMatch(/^bom-crlf\.csv dòng 6:/);
    expect(lines[2]).toMatch(/^bom-crlf\.csv dòng 8:/);
  });

  it('reports exact physical line for unclosed quote syntax errors after CRLF multiline fields', () => {
    const schema = z.object({ a: z.string(), b: z.string() });
    const text = 'a,b\r\n1,"line1\r\nline2"\r\n2,"unclosed';
    expect(() => readCsv(text, schema, 'bad.csv')).toThrow(/^bad\.csv dòng 4:/);
  });
});

describe('L4: header-only CSV validation', () => {
  const strictSchema = z.object({ a: z.string(), b: z.string() }).strict();

  it('rejects header-only CSV missing a required column', () => {
    expect(() => readCsv('a\n', strictSchema, 'missing.csv')).toThrow(/b/);
  });

  it('rejects header-only CSV with an unknown extra column on strict schema', () => {
    expect(() => readCsv('a,b,extra\n', strictSchema, 'extra.csv')).toThrow(/extra/);
  });

  it('allows header-only valid raceRowSchema without optional local_grade', () => {
    const header =
      'slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url\n';
    expect(readCsv(header, raceRowSchema, 'races.csv')).toEqual([]);
  });
});
