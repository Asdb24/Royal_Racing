import fs from 'node:fs/promises';
import path from 'node:path';
import { renderInvoicePdf } from '../src/modules/invoicing';
import { INVOICE_SAMPLES } from './invoice-sample-fixtures';

const OUTPUT_DIR = path.resolve(import.meta.dirname, '../../reports/p4-invoice');
const VERIFY_BASE_URL = 'https://royal-racing.example';
const SAMPLE_SECRET = 'sample-preview-secret-not-for-production-use-01';

async function main(): Promise<void> {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  for (const sample of INVOICE_SAMPLES) {
    const pdfBytes = await renderInvoicePdf(sample.invoice, sample.locale, {
      verifyBaseUrl: VERIFY_BASE_URL,
      verifySecret: SAMPLE_SECRET,
    });
    const outPath = path.join(OUTPUT_DIR, sample.file);
    await fs.writeFile(outPath, pdfBytes);
    console.log(`${sample.file}: ${pdfBytes.byteLength} bytes`);
  }
}

await main();
