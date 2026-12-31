import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = path.resolve(process.cwd(), 'src');
const SECRET_ENV_NAMES = [
  'AUTH_SECRET',
  'TICKET_SECRET',
  'PAYMENT_SIMULATOR_SECRET',
  'JOBS_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'REVALIDATE_SECRET',
  'BALLOT_SEED_KEY',
  'DATABASE_URL',
  'SMTP_URL',
] as const;

const SERVER_ONLY_FILES = new Set([
  path.join(SRC_ROOT, 'env.ts'),
  path.join(SRC_ROOT, 'db', 'client.ts'),
]);

const SERVER_ONLY_PACKAGES = new Set([
  'node:crypto',
  'crypto',
  'pg',
  'nodemailer',
  'pdfkit',
  'stripe',
]);

function walkSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(full));
    } else if (/\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function hasDirective(code: string, directive: 'use client' | 'use server'): boolean {
  const stripped = code.replace(/^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*/, '');
  const pattern = directive === 'use client' ? /^['"]use client['"]\s*;?/ : /^['"]use server['"]\s*;?/;
  return pattern.test(stripped);
}

function isTypeOnlyNamedImport(stmt: string): boolean {
  const match = /^import\s+\{([^}]*)\}\s+from\s+/.exec(stmt);
  if (!match) return false;
  const items = match[1]!.split(',').map((s) => s.trim()).filter(Boolean);
  return items.length > 0 && items.every((item) => item.startsWith('type '));
}

function extractRuntimeSpecifiers(code: string): string[] {
  const specs: string[] = [];
  const lines = code.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trimStart();
    if (trimmed.startsWith('import type ') || trimmed.startsWith('export type ')) continue;
    if (!trimmed.startsWith('import ') && !trimmed.startsWith('export ')) continue;
    let stmt = trimmed;
    let j = i;
    while (!stmt.includes(';') && !stmt.includes("'") && !stmt.includes('"') && j + 1 < lines.length && j - i < 15) {
      j += 1;
      stmt += ` ${lines[j]!.trim()}`;
    }
    if (isTypeOnlyNamedImport(stmt)) continue;
    const m = /(?:from\s+|^import\s+)['"]([^'"]+)['"]/.exec(stmt);
    if (m) specs.push(m[1]!);
  }
  const dynRe = /import\(['"]([^'"]+)['"]\)/g;
  for (const m of code.matchAll(dynRe)) {
    specs.push(m[1]!);
  }
  return specs;
}

const resolveCache = new Map<string, string | null>();

function resolveModule(fromFile: string, specifier: string): string | null {
  const key = `${path.dirname(fromFile)}|${specifier}`;
  if (resolveCache.has(key)) return resolveCache.get(key) ?? null;
  let base: string | null = null;
  if (specifier.startsWith('@/')) {
    base = path.join(SRC_ROOT, specifier.slice(2));
  } else if (specifier.startsWith('.')) {
    base = path.resolve(path.dirname(fromFile), specifier);
  }
  if (!base) {
    resolveCache.set(key, null);
    return null;
  }
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  const hit = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) ?? null;
  resolveCache.set(key, hit);
  return hit;
}

function findClientSecretLeaks(clientFiles: string[]): string[] {
  const violations: string[] = [];
  const fileCache = new Map<string, { code: string; specs: string[] }>();
  const readCached = (file: string) => {
    let entry = fileCache.get(file);
    if (!entry) {
      const code = fs.readFileSync(file, 'utf8');
      entry = { code, specs: extractRuntimeSpecifiers(code) };
      fileCache.set(file, entry);
    }
    return entry;
  };
  for (const entry of clientFiles) {
    const queue = [entry];
    const visited = new Set<string>();
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (visited.has(file)) continue;
      visited.add(file);
      const { code, specs } = readCached(file);
      if (file !== entry && hasDirective(code, 'use server')) continue;
      for (const secret of SECRET_ENV_NAMES) {
        if (code.includes(`process.env.${secret}`) || code.includes(`process.env['${secret}']`)) {
          violations.push(`${path.relative(SRC_ROOT, entry)} -> ${path.relative(SRC_ROOT, file)}: env ${secret}`);
        }
      }
      for (const spec of specs) {
        if (SERVER_ONLY_PACKAGES.has(spec)) {
          violations.push(`${path.relative(SRC_ROOT, entry)} -> ${path.relative(SRC_ROOT, file)}: pkg ${spec}`);
          continue;
        }
        const resolved = resolveModule(file, spec);
        if (!resolved) continue;
        if (SERVER_ONLY_FILES.has(resolved)) {
          violations.push(`${path.relative(SRC_ROOT, entry)} -> ${path.relative(SRC_ROOT, file)}: file ${spec}`);
          continue;
        }
        queue.push(resolved);
      }
    }
  }
  return violations;
}

describe('client bundle secret leak static audit', () => {
  it('ensures no use-client component transitively imports server secrets, env.ts, db/client, or server packages', () => {
    const allFiles = walkSourceFiles(SRC_ROOT);
    const clientFiles = allFiles.filter((f) => hasDirective(fs.readFileSync(f, 'utf8'), 'use client'));
    expect(clientFiles.length).toBeGreaterThan(0);
    expect(findClientSecretLeaks(clientFiles)).toEqual([]);
  });

  it('ensures no NEXT_PUBLIC_ variable exposes a server secret name', () => {
    const allFiles = walkSourceFiles(SRC_ROOT);
    const hits: string[] = [];
    const re = /NEXT_PUBLIC_[A-Z0-9_]*/g;
    for (const file of allFiles) {
      const code = fs.readFileSync(file, 'utf8');
      for (const match of code.matchAll(re)) {
        hits.push(`${path.relative(SRC_ROOT, file)}: ${match[0]}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
