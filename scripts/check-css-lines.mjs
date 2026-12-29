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

/** @param {string} source @returns {string} */
function stripCssComments(source) {
  let out = '';
  let quote = '';
  let inComment = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i += 1;
      } else if (ch === '\n') {
        out += ch;
      }
      continue;
    }
    if (quote) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 1;
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '\\' && next !== undefined) {
      out += ch + next;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
    out += ch;
  }
  return out;
}

/** @param {string} source @returns {number} */
function countEffectiveCssLines(source) {
  const withoutComments = stripCssComments(source);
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
