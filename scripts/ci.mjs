import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';
const defaultDatabaseUrl = 'postgres://royal:royal@127.0.0.1:5433/royal';
const defaultSiteUrl = 'http://127.0.0.1:3100';

/**
 * @typedef {{ name: string; status: 'PASS' | 'FAIL' | 'SKIP'; durationMs: number; output: string }} StepResult
 */

/**
 * @param {string} name
 * @param {string} command
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<StepResult>}
 */
function runStep(name, command, args, env) {
  return new Promise((resolve) => {
    const start = performance.now();
    let output = '';
    const useShell = isWin && command.endsWith('.cmd');
    const child = useShell
      ? spawn([command, ...args].join(' '), { env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(command, args, { env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });

    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.on('error', (err) => {
      output += `\nFailed to start ${command}: ${err.message}\n`;
      resolve({ name, status: 'FAIL', durationMs: Math.round(performance.now() - start), output });
    });
    child.on('close', (code) => {
      resolve({ name, status: code === 0 ? 'PASS' : 'FAIL', durationMs: Math.round(performance.now() - start), output });
    });
  });
}

function formatDuration(ms) {
  return `${(ms / 1000).toFixed(2)}s`;
}

/** @param {StepResult[]} results */
function printSummary(results) {
  const nameWidth = Math.max('Step'.length, ...results.map((r) => r.name.length));
  const statusWidth = 6;
  const timeWidth = 9;
  const line = `${'-'.repeat(nameWidth + 2)}+${'-'.repeat(statusWidth + 2)}+${'-'.repeat(timeWidth + 2)}`;

  console.log('\nCI Summary:');
  console.log(line);
  console.log(` ${'Step'.padEnd(nameWidth)} | ${'Status'.padEnd(statusWidth)} | ${'Time'.padStart(timeWidth)} `);
  console.log(line);
  for (const r of results) {
    console.log(` ${r.name.padEnd(nameWidth)} | ${r.status.padEnd(statusWidth)} | ${formatDuration(r.durationMs).padStart(timeWidth)} `);
  }
  console.log(line);
}

/** @param {StepResult[]} results */
function printFailures(results) {
  for (const r of results) {
    if (r.status === 'FAIL') {
      console.error(`\n=== FAILED STEP: ${r.name} ===`);
      console.error(r.output.trimEnd());
      console.error(`=== END FAILED STEP: ${r.name} ===`);
    }
  }
}

/** @param {StepResult[]} results */
async function runPhase2And3(results) {
  console.log('Phase 2: running build without runtime environment variables...');
  const buildEnv = { ...process.env };
  delete buildEnv.DATABASE_URL;
  delete buildEnv.SITE_URL;
  delete buildEnv.AUTH_SECRET;
  delete buildEnv.SMTP_URL;
  delete buildEnv.MAIL_FROM;
  delete buildEnv.TRUSTED_PROXIES;
  const buildResult = await runStep('build', npmCmd, ['run', 'build'], buildEnv);
  results.push(buildResult);

  if (buildResult.status === 'FAIL') {
    results.push(
      { name: 'db:up', status: 'SKIP', durationMs: 0, output: '' },
      { name: 'test:pg', status: 'SKIP', durationMs: 0, output: '' },
      { name: 'e2e', status: 'SKIP', durationMs: 0, output: '' },
    );
    return;
  }

  const ephemeralAuthSecret = process.env.AUTH_SECRET || crypto.randomBytes(32).toString('base64url');
  const dbUpEnv = { ...process.env, AUTH_SECRET: ephemeralAuthSecret };
  console.log('Phase 3: starting PostgreSQL in Docker and running test:pg + e2e...');
  const dbResult = await runStep(
    'db:up',
    'docker',
    ['compose', 'up', '-d', '--wait', 'db'],
    dbUpEnv,
  );
  results.push(dbResult);
  if (dbResult.status === 'FAIL') {
    results.push(
      { name: 'test:pg', status: 'SKIP', durationMs: 0, output: '' },
      { name: 'e2e', status: 'SKIP', durationMs: 0, output: '' },
    );
    return;
  }

  const pgTestEnv = {
    ...process.env,
    TEST_DATABASE_URL: process.env.TEST_DATABASE_URL || defaultDatabaseUrl,
  };
  const pgTestResult = await runStep('test:pg', npmCmd, ['run', 'test:pg'], pgTestEnv);
  results.push(pgTestResult);

  const e2eEnv = {
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL || defaultDatabaseUrl,
    SITE_URL: process.env.SITE_URL || defaultSiteUrl,
    AUTH_SECRET: ephemeralAuthSecret,
    SMTP_URL: process.env.SMTP_URL || 'smtp://127.0.0.1:1025',
    MAIL_FROM: process.env.MAIL_FROM || 'Royal Racing <noreply@royal-racing.example>',
    PLAYWRIGHT_SKIP_BUILD: '1',
  };
  results.push(await runStep('e2e', npmCmd, ['run', 'e2e'], e2eEnv));
}

async function main() {
  /** @type {StepResult[]} */
  const results = [];
  console.log('Phase 1: running typecheck, lint, and test in parallel...');
  const phase1 = await Promise.all([
    runStep('typecheck', npmCmd, ['run', 'typecheck'], process.env),
    runStep('lint', npmCmd, ['run', 'lint'], process.env),
    runStep('test', npmCmd, ['run', 'test'], process.env),
  ]);
  results.push(...phase1);

  if (phase1.some((r) => r.status === 'FAIL')) {
    results.push(
      { name: 'build', status: 'SKIP', durationMs: 0, output: '' },
      { name: 'db:up', status: 'SKIP', durationMs: 0, output: '' },
      { name: 'test:pg', status: 'SKIP', durationMs: 0, output: '' },
      { name: 'e2e', status: 'SKIP', durationMs: 0, output: '' },
    );
  } else {
    await runPhase2And3(results);
  }

  printFailures(results);
  printSummary(results);
  process.exitCode = results.some((r) => r.status === 'FAIL') ? 1 : 0;
}

main();
