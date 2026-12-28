import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseEnv } from './env';

const SCRIPT_PATH = path.resolve(import.meta.dirname, '../scripts/setup-env.mjs');
const EXAMPLE_TEMPLATE = [
  'DATABASE_URL=postgres://royal:royal@localhost:5433/royal',
  'SITE_URL=http://localhost:3000',
  'AUTH_SECRET=',
  'SMTP_URL=smtp://127.0.0.1:1025',
  'MAIL_FROM=Royal Racing <noreply@royal-racing.example>',
  '# TRUSTED_PROXIES=127.0.0.1',
  '',
].join('\n');

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-setup-env-'));
  tempDirs.push(dir);
  fs.writeFileSync(path.join(dir, '.env.example'), EXAMPLE_TEMPLATE, 'utf8');
  return dir;
}

function parseDotEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return out;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('scripts/setup-env.mjs', () => {
  it('creates .env with a unique random AUTH_SECRET without printing it', () => {
    const dirA = makeTempProject();
    const runA = spawnSync(process.execPath, [SCRIPT_PATH], { cwd: dirA, encoding: 'utf8' });
    expect(runA.status).toBe(0);
    const contentA = fs.readFileSync(path.join(dirA, '.env'), 'utf8');
    const varsA = parseDotEnv(contentA);
    expect(varsA.AUTH_SECRET).toBeDefined();
    expect(varsA.AUTH_SECRET!.length).toBeGreaterThanOrEqual(32);
    expect(parseEnv(varsA).AUTH_SECRET).toBe(varsA.AUTH_SECRET);
    expect(runA.stdout).not.toContain(varsA.AUTH_SECRET!);
    expect(runA.stderr).not.toContain(varsA.AUTH_SECRET!);

    const dirB = makeTempProject();
    const runB = spawnSync(process.execPath, [SCRIPT_PATH], { cwd: dirB, encoding: 'utf8' });
    expect(runB.status).toBe(0);
    const varsB = parseDotEnv(fs.readFileSync(path.join(dirB, '.env'), 'utf8'));
    expect(varsB.AUTH_SECRET).not.toBe(varsA.AUTH_SECRET);
  });

  it('does not overwrite an existing .env file', () => {
    const dir = makeTempProject();
    const existing = 'DATABASE_URL=postgres://custom\nAUTH_SECRET=keep-me-unchanged-1234567890123456\n';
    fs.writeFileSync(path.join(dir, '.env'), existing, 'utf8');

    const run = spawnSync(process.execPath, [SCRIPT_PATH], { cwd: dir, encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(fs.readFileSync(path.join(dir, '.env'), 'utf8')).toBe(existing);
  });

  it('preserves CRLF line endings when .env.example uses CRLF', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-setup-env-crlf-'));
    tempDirs.push(dir);
    fs.writeFileSync(
      path.join(dir, '.env.example'),
      EXAMPLE_TEMPLATE.replace(/\n/g, '\r\n'),
      'utf8',
    );
    const run = spawnSync(process.execPath, [SCRIPT_PATH], { cwd: dir, encoding: 'utf8' });
    expect(run.status).toBe(0);
    const content = fs.readFileSync(path.join(dir, '.env'), 'utf8');
    expect(content).toContain('\r\n');
    expect(content.replace(/\r\n/g, '')).not.toContain('\n');
  });
});
