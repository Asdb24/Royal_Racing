import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const MAX_EFFECTIVE_LINES = 250;
const ROOT = process.cwd();
const SRC_DIR = join(ROOT, 'src');

/** @param {string} dir @returns {string[]} */
function findCssFiles(dir) {
  /** @type {string[]} */
  const files = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const info = statSync(fullPath);
    if (info.isDirectory()) {
      files.push(...findCssFiles(fullPath));
    } else if (entry.endsWith('.css')) {
      files.push(fullPath);
    }
  }
  return files;
}

/** @param {string} source @returns {number} */
function countEffectiveCssLines(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  return withoutComments
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0).length;
}

const offending = [];
for (const file of findCssFiles(SRC_DIR)) {
  const lines = countEffectiveCssLines(readFileSync(file, 'utf8'));
  if (lines > MAX_EFFECTIVE_LINES) {
    offending.push({ file: relative(ROOT, file).replace(/\\/g, '/'), lines });
  }
}

if (offending.length > 0) {
  console.error(
    `CSS line-count check failed (limit ${MAX_EFFECTIVE_LINES} effective lines):`,
  );
  for (const item of offending) {
    console.error(`  ${item.file}: ${item.lines} effective lines`);
  }
  process.exitCode = 1;
} else {
  console.log(`CSS line-count check passed (all files <= ${MAX_EFFECTIVE_LINES} effective lines).`);
}
