import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderInvoicePdf } from '../src/modules/invoicing';
import { INVOICE_SAMPLES } from './invoice-sample-fixtures';

const DEFAULT_OUTPUT_DIR = path.resolve(import.meta.dirname, '../test-results/invoice-samples');
const VERIFY_BASE_URL = 'https://royal-racing.example';
const SAMPLE_SECRET = 'sample-preview-secret-not-for-production-use-01';

export function resolveOutputDir(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--out' || arg === '--dir') {
      const value = argv[i + 1];
      if (!value || value.startsWith('-')) {
        throw new Error(`Missing directory path after ${arg}`);
      }
      return path.resolve(value);
    }
    if (arg.startsWith('--out=') || arg.startsWith('--dir=')) {
      const value = arg.slice(arg.indexOf('=') + 1);
      if (!value) throw new Error(`Missing directory path for ${arg}`);
      return path.resolve(value);
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown flag: ${arg}`);
    }
    return path.resolve(arg);
  }
  return DEFAULT_OUTPUT_DIR;
}

export async function generateInvoiceSamples(outputDir: string = DEFAULT_OUTPUT_DIR): Promise<string[]> {
  await fs.mkdir(outputDir, { recursive: true });
  const written: string[] = [];
  for (const sample of INVOICE_SAMPLES) {
    const pdfBytes = await renderInvoicePdf(sample.invoice, sample.locale, {
      verifyBaseUrl: VERIFY_BASE_URL,
      verifySecret: SAMPLE_SECRET,
    });
    const outPath = path.join(outputDir, sample.file);
    await fs.writeFile(outPath, pdfBytes);
    written.push(outPath);
  }
  return written;
}

async function main(): Promise<void> {
  const outputDir = resolveOutputDir(process.argv.slice(2));
  const written = await generateInvoiceSamples(outputDir);
  for (const outPath of written) {
    const stat = await fs.stat(outPath);
    console.log(`${path.basename(outPath)}: ${stat.size} bytes`);
  }
}

const isMain =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1]!)).href;

if (isMain) {
  await main();
}
