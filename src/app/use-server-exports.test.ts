import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => join(dir, name));
}

// Next.js refuses a 'use server' file at run time when it exports anything but async functions.
describe("'use server' files", () => {
  it('export only async functions and types', () => {
    const files = listSourceFiles('src').filter((file) =>
      /^\s*['"]use server['"]/.test(readFileSync(file, 'utf8')),
    );
    expect(files.length).toBeGreaterThan(10);

    const badExports = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .filter((line) => /^export\b/.test(line))
        .filter((line) => !/^export (async function|type|interface)\b/.test(line))
        .map((line) => `${file}: ${line}`),
    );
    expect(badExports).toEqual([]);
  });
});
