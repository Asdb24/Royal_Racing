import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { INVOICE_SAMPLES } from '../../../scripts/invoice-sample-fixtures';

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Item 13: scripts/invoice-samples.ts output directory', () => {
  it('defaults to test-results/invoice-samples inside the repo', async () => {
    const mod = await import('../../../scripts/invoice-samples');
    expect(typeof mod.resolveOutputDir).toBe('function');
    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    expect(mod.resolveOutputDir([])).toBe(path.join(repoRoot, 'test-results', 'invoice-samples'));
  });

  it('accepts target directory via positional arg, --out, --dir, or = syntax and throws on missing value', async () => {
    const mod = await import('../../../scripts/invoice-samples');
    const custom = path.join(os.tmpdir(), 'custom-invoice-dir');
    expect(mod.resolveOutputDir([custom])).toBe(path.resolve(custom));
    expect(mod.resolveOutputDir(['--out', custom])).toBe(path.resolve(custom));
    expect(mod.resolveOutputDir([`--out=${custom}`])).toBe(path.resolve(custom));
    expect(mod.resolveOutputDir([`--dir=${custom}`])).toBe(path.resolve(custom));
    expect(() => mod.resolveOutputDir(['--out'])).toThrow();
    expect(() => mod.resolveOutputDir(['--dir'])).toThrow();
    expect(() => mod.resolveOutputDir(['--unknown', custom])).toThrow();
  });

  it('writes all sample PDFs into the target directory', async () => {
    const mod = await import('../../../scripts/invoice-samples');
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rr-inv-samples-'));
    tempDirs.push(outDir);
    const written = await mod.generateInvoiceSamples(outDir);
    expect(written).toHaveLength(INVOICE_SAMPLES.length);
    for (const filePath of written) {
      const stat = await fs.stat(filePath);
      expect(stat.size).toBeGreaterThan(1000);
    }
  });
});
