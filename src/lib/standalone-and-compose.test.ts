import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadOptionalEnvFile,
  prepareStandaloneAssets,
  resolveBindHost,
} from '../../scripts/start-standalone.mjs';

const ROOT = process.cwd();
let tmpRoot: string;

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-standalone-'));
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  delete process.env.RR_TEST_ENV_ONE;
  delete process.env.RR_TEST_ENV_EXISTING;
});

function writeTemp(rel: string, content: string): void {
  const full = path.join(tmpRoot, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

describe('start-standalone.mjs helpers', () => {
  it('copies static, public, drizzle journal, and data into .next/standalone', () => {
    writeTemp('.next/static/chunks/main.js', 'console.log(1);');
    writeTemp('.next/standalone/server.js', '// built');
    writeTemp('public/robots.txt', 'User-agent: *');
    writeTemp('drizzle/meta/_journal.json', '{"entries":[]}');
    writeTemp('data/venues.csv', 'slug\ntokyo\n');

    prepareStandaloneAssets(tmpRoot);

    const out = path.join(tmpRoot, '.next', 'standalone');
    expect(fs.readFileSync(path.join(out, '.next/static/chunks/main.js'), 'utf8')).toBe('console.log(1);');
    expect(fs.readFileSync(path.join(out, 'public/robots.txt'), 'utf8')).toBe('User-agent: *');
    expect(fs.readFileSync(path.join(out, 'drizzle/meta/_journal.json'), 'utf8')).toBe('{"entries":[]}');
    expect(fs.readFileSync(path.join(out, 'data/venues.csv'), 'utf8')).toBe('slug\ntokyo\n');
  });

  it('drops copies of folders that no longer exist in the source', () => {
    writeTemp('.next/static/chunks/main.js', '1');
    writeTemp('.next/standalone/server.js', '// built');
    writeTemp('.next/standalone/public/old.txt', 'old');
    writeTemp('.next/standalone/data/old.csv', 'old');

    prepareStandaloneAssets(tmpRoot);

    expect(fs.existsSync(path.join(tmpRoot, '.next/standalone/public'))).toBe(false);
    expect(fs.existsSync(path.join(tmpRoot, '.next/standalone/data'))).toBe(false);
  });

  it('refuses to delete existing static assets when standalone build output is missing', () => {
    writeTemp('.next/standalone/.next/static/keep.js', 'keep');
    expect(() => prepareStandaloneAssets(tmpRoot)).toThrow(/npm run build/i);
    expect(fs.readFileSync(path.join(tmpRoot, '.next/standalone/.next/static/keep.js'), 'utf8')).toBe('keep');
  });

  it('loads .env without overwriting existing env keys or printing values', () => {
    expect(() => loadOptionalEnvFile(tmpRoot)).not.toThrow();

    process.env.RR_TEST_ENV_EXISTING = 'keep-me';
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      writeTemp('.env', 'RR_TEST_ENV_ONE=secret-sentinel-val\nRR_TEST_ENV_EXISTING=override\n');
      loadOptionalEnvFile(tmpRoot);
      expect(process.env.RR_TEST_ENV_ONE).toBe('secret-sentinel-val');
      expect(process.env.RR_TEST_ENV_EXISTING).toBe('keep-me');
      const output = [
        ...stdoutSpy.mock.calls.map((c) => String(c[0])),
        ...stderrSpy.mock.calls.map((c) => String(c[0])),
        ...logSpy.mock.calls.map((c) => c.join(' ')),
        ...errSpy.mock.calls.map((c) => c.join(' ')),
      ].join('\n');
      expect(output).not.toContain('secret-sentinel-val');
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});

describe('starting the standalone server', () => {
  // Docker and many shells set HOSTNAME to the machine's own name, which the server cannot always listen on.
  it('listens on every address and takes its port from the environment first', () => {
    writeTemp('.next/static/a.js', '');
    writeTemp('.next/standalone/server.js', 'console.log(JSON.stringify([process.env.HOSTNAME, process.env.PORT]));');
    const start = (extra: Record<string, string>) => {
      const env: NodeJS.ProcessEnv = { ...process.env, HOSTNAME: 'container-abc123', SITE_URL: 'http://127.0.0.1:3123', ...extra };
      if (!extra.PORT) delete env.PORT;
      const run = spawnSync(process.execPath, [path.join(ROOT, 'scripts/start-standalone.mjs')], { cwd: tmpRoot, env, encoding: 'utf8' });
      return JSON.parse(run.stdout) as unknown;
    };
    expect(start({})).toEqual(['0.0.0.0', '3123']);
    expect(start({ PORT: '3999' })).toEqual(['0.0.0.0', '3999']);
    // An address is a choice somebody made, for example behind a proxy on the same machine.
    for (const address of ['127.0.0.1', '::1', 'localhost']) expect(start({ HOSTNAME: address })).toEqual([address, '3123']);
  });

  it.each([['[::1]', '::1'], ['LocalHost', 'localhost'], ['fe80::1%eth0', '0.0.0.0'], ['  ', '0.0.0.0'], [undefined, '0.0.0.0']])('binds %s to %s', (given, bound) => {
    expect(resolveBindHost(given)).toBe(bound);
  });

  it('gives the browser tests their own port and no payment keys, whatever .env says', () => {
    const config = fs.readFileSync(path.join(ROOT, 'playwright.config.ts'), 'utf8');
    for (const line of ['PORT: port', "STRIPE_SECRET_KEY: ''", "STRIPE_WEBHOOK_SECRET: ''"]) expect(config).toContain(line);
  });
});

describe('compose.yaml and deployment docs', () => {
  it('uses ${POSTGRES_PASSWORD:-royal} with no hardcoded password in compose.yaml', () => {
    const compose = fs.readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
    expect(compose).toContain('POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-royal}');
    expect(compose).not.toContain('POSTGRES_PASSWORD: royal');
    expect(compose).not.toContain(':royal@');
    const matches = compose.match(/postgres:\/\/royal:\$\{POSTGRES_PASSWORD:-royal\}@db:5432\/royal/g) ?? [];
    expect(matches.length).toBe(2);
  });

  it('documents POSTGRES_PASSWORD, --keep-existing, and start-standalone.mjs with no em-dashes', () => {
    const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
    const deployDoc = fs.readFileSync(path.join(ROOT, 'docs/DEPLOY.md'), 'utf8');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

    expect(envExample).toContain('POSTGRES_PASSWORD');
    expect(envExample).toMatch(/percent-encode/i);
    expect(deployDoc).toContain('POSTGRES_PASSWORD');
    expect(deployDoc).toContain('--keep-existing');
    expect(deployDoc).toContain('percent-encode');
    expect(readme).toContain('drizzle/meta/_journal.json');
    expect(readme).toContain('data/');
    expect(readme).toContain('--keep-existing');

    expect(envExample).not.toContain('\u2014');
    expect(deployDoc).not.toContain('\u2014');
    expect(readme).not.toContain('\u2014');
  });
});
