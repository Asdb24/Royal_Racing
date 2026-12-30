import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';
const composeDatabaseUrl = `postgres://royal:royal@127.0.0.1:${process.env.PG_PORT || 5433}`;
const unitTestDatabase = 'royal_ci_test';
// The selling specs only touch databases whose name starts with rr_test_.
const browserTestDatabase = 'rr_test_e2e';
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

/**
 * Runs steps in order. After the first failure the rest are listed as skipped.
 * @param {StepResult[]} results
 * @param {{ name: string; command: string; args: string[]; env: NodeJS.ProcessEnv }[]} steps
 */
async function runInOrder(results, steps) {
  for (const step of steps) {
    if (results.some((r) => r.status === 'FAIL')) {
      results.push({ name: step.name, status: 'SKIP', durationMs: 0, output: '' });
      continue;
    }
    console.log(`Running ${step.name}...`);
    results.push(await runStep(step.name, step.command, step.args, step.env));
  }
}

/** Fresh secrets for this run only: Docker Compose and the app refuse to start without them. */
function withRunSecrets() {
  const env = { ...process.env };
  for (const name of ['AUTH_SECRET', 'TICKET_SECRET', 'PAYMENT_SIMULATOR_SECRET', 'JOBS_SECRET']) {
    env[name] ||= crypto.randomBytes(32).toString('base64url');
  }
  return env;
}

function buildOnlyEnv() {
  const env = { ...process.env };
  for (const name of [
    'DATABASE_URL', 'SITE_URL', 'AUTH_SECRET', 'TICKET_SECRET', 'PAYMENT_SIMULATOR_SECRET',
    'JOBS_SECRET', 'SMTP_URL', 'MAIL_FROM', 'TRUSTED_PROXIES', 'DEMO_MODE',
  ]) {
    delete env[name];
  }
  return env;
}

function sequentialSteps() {
  const runEnv = withRunSecrets();
  const appEnv = {
    ...runEnv,
    DATABASE_URL: `${composeDatabaseUrl}/${browserTestDatabase}`,
    SITE_URL: process.env.SITE_URL || defaultSiteUrl,
    PLAYWRIGHT_SKIP_BUILD: '1',
  };
  const pgEnv = { ...process.env, TEST_DATABASE_URL: `${composeDatabaseUrl}/${unitTestDatabase}` };
  // Both suites change or empty tables, so each gets a database of its own.
  const recreateTestDbs = [
    'compose', 'exec', '-T', 'db', 'psql', '-U', 'royal', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
    ...[unitTestDatabase, browserTestDatabase].flatMap((name) => [
      '-c', `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`,
      '-c', `CREATE DATABASE ${name}`,
    ]),
  ];
  /** @param {string} name @param {string[]} args @param {NodeJS.ProcessEnv} env */
  const npmStep = (name, args, env) => ({ name, command: npmCmd, args: ['run', ...args], env });
  return [
    npmStep('build', ['build'], buildOnlyEnv()),
    { name: 'db:up', command: 'docker', args: ['compose', 'up', '-d', '--wait', 'db'], env: runEnv },
    { name: 'db:test', command: 'docker', args: recreateTestDbs, env: runEnv },
    npmStep('test:pg', ['test:pg'], pgEnv),
    npmStep('db:setup', ['db:setup'], appEnv),
    npmStep('e2e', ['e2e', '--', '--project=chromium', '--grep-invert', '4x.CPU'], appEnv),
    // Changes the booking rules, so it runs after the specs that rely on them.
    npmStep('e2e:rules', ['e2e', '--', '--project=booking-rules', '--no-deps'], appEnv),
    npmStep('e2e:demo', ['e2e', '--', '--project=demo'], { ...appEnv, E2E_DEMO: '1' }),
    // Frame timing is only meaningful when nothing else runs beside it.
    npmStep('e2e:smooth', ['e2e', '--', '--project=chromium', '--workers=1', '--grep', '4x.CPU'], appEnv),
  ];
}

async function main() {
  /** @type {StepResult[]} */
  const results = [];
  console.log('Running typecheck, lint and test in parallel...');
  const phase1 = await Promise.all([
    runStep('typecheck', npmCmd, ['run', 'typecheck'], process.env),
    runStep('lint', npmCmd, ['run', 'lint'], process.env),
    runStep('test', npmCmd, ['run', 'test'], process.env),
  ]);
  results.push(...phase1);

  await runInOrder(results, sequentialSteps());

  printFailures(results);
  printSummary(results);
  process.exitCode = results.some((r) => r.status === 'FAIL') ? 1 : 0;
}

main();
