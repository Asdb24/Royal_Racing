import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';
const defaultDatabaseUrl = 'postgres://royal:royal@127.0.0.1:5433/royal';

/**
 * @param {string} name
 * @param {string} command
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<{ name: string; status: 'PASS' | 'FAIL'; durationMs: number; output: string }>}
 */
function runStep(name, command, args, env) {
  return new Promise((resolve) => {
    const start = performance.now();
    let output = '';

    const child = spawn(command, args, {
      env,
      shell: isWin && command.endsWith('.cmd'),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stdout.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      output += chunk.toString();
    });

    child.on('error', (err) => {
      output += `\nFailed to start ${command}: ${err.message}\n`;
      resolve({
        name,
        status: 'FAIL',
        durationMs: Math.round(performance.now() - start),
        output,
      });
    });

    child.on('close', (code) => {
      resolve({
        name,
        status: code === 0 ? 'PASS' : 'FAIL',
        durationMs: Math.round(performance.now() - start),
        output,
      });
    });
  });
}

function formatDuration(ms) {
  return `${(ms / 1000).toFixed(2)}s`;
}

function printSummary(results) {
  const nameWidth = Math.max('Step'.length, ...results.map((r) => r.name.length));
  const statusWidth = 6;
  const timeWidth = 9;
  const line = `${'-'.repeat(nameWidth + 2)}+${'-'.repeat(statusWidth + 2)}+${'-'.repeat(timeWidth + 2)}`;

  console.log('\nCI Summary:');
  console.log(line);
  console.log(
    ` ${'Step'.padEnd(nameWidth)} | ${'Status'.padEnd(statusWidth)} | ${'Time'.padStart(timeWidth)} `,
  );
  console.log(line);
  for (const r of results) {
    console.log(
      ` ${r.name.padEnd(nameWidth)} | ${r.status.padEnd(statusWidth)} | ${formatDuration(r.durationMs).padStart(timeWidth)} `,
    );
  }
  console.log(line);
}

async function runBuildAndE2e(results) {
  console.log('Phase 2: running build without DATABASE_URL...');
  const buildEnv = { ...process.env };
  delete buildEnv.DATABASE_URL;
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

  console.log('Phase 3: starting PostgreSQL in Docker and running test:pg + e2e...');
  const dbResult = await runStep(
    'db:up',
    'docker',
    ['compose', 'up', '-d', '--wait', 'db'],
    process.env,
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
  };
  const e2eResult = await runStep('e2e', npmCmd, ['run', 'e2e'], e2eEnv);
  results.push(e2eResult);
}

async function main() {
  /** @type {Array<{ name: string; status: 'PASS' | 'FAIL' | 'SKIP'; durationMs: number; output: string }>} */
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
    await runBuildAndE2e(results);
  }

  for (const r of results) {
    if (r.status === 'FAIL') {
      console.error(`\n=== FAILED STEP: ${r.name} ===`);
      console.error(r.output.trimEnd());
      console.error(`=== END FAILED STEP: ${r.name} ===`);
    }
  }

  printSummary(results);

  const failed = results.some((r) => r.status === 'FAIL');
  process.exitCode = failed ? 1 : 0;
}

main();
