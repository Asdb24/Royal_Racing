import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from './lib/csv.mjs';
import { loadSourceIndex, verifyRow } from './lib/source-verify.mjs';

function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error('Usage: node scripts/data/check-sourced.mjs <source-dir> <csv...>');
    process.exit(2);
  }
  const [sourceDir, ...csvFiles] = args;
  const resolvedSourceDir = path.resolve(sourceDir);
  const sourceIndex = loadSourceIndex(resolvedSourceDir);
  if (sourceIndex.size === 0) {
    console.error(`No source .txt files with SOURCE: header found in ${resolvedSourceDir}`);
    process.exit(2);
  }

  let totalRows = 0;
  const allErrors = [];
  for (const csvFile of csvFiles) {
    const raw = fs.readFileSync(path.resolve(csvFile), 'utf8');
    const { rows } = parseCsv(raw, { rejectBom: true, rejectCrlf: true });
    for (let i = 0; i < rows.length; i++) {
      totalRows++;
      const label = `${csvFile}:${i + 2}`;
      allErrors.push(...verifyRow(rows[i], label, sourceIndex));
    }
  }

  if (allErrors.length > 0) {
    console.error(`SOURCE CHECK FAILED: ${allErrors.length} error(s) across ${totalRows} row(s).`);
    for (const err of allErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(`SOURCE CHECK PASSED: ${totalRows} row(s) verified against ${sourceIndex.size} source file(s).`);
}

main();
