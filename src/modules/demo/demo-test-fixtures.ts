import { afterEach, beforeEach } from 'vitest';

/**
 * Enables `DEMO_MODE=true` for every test in the current file/describe block,
 * restoring the exact prior `process.env.DEMO_MODE` state after each test.
 */
export function enableDemoModeForTest(): void {
  let hadKey = false;
  let prevValue: string | undefined;

  beforeEach(() => {
    hadKey = Object.prototype.hasOwnProperty.call(process.env, 'DEMO_MODE');
    prevValue = process.env.DEMO_MODE;
    process.env.DEMO_MODE = 'true';
  });

  afterEach(() => {
    if (hadKey && prevValue !== undefined) {
      process.env.DEMO_MODE = prevValue;
    } else {
      delete process.env.DEMO_MODE;
    }
  });
}

/**
 * Runs `fn` with `process.env.DEMO_MODE` temporarily set to `value` (or deleted
 * when `undefined`), restoring the exact prior state in `finally`.
 */
export async function withDemoModeEnv<T>(
  value: string | undefined,
  fn: () => T | Promise<T>,
): Promise<T> {
  const hadKey = Object.prototype.hasOwnProperty.call(process.env, 'DEMO_MODE');
  const prevValue = process.env.DEMO_MODE;
  if (value === undefined) {
    delete process.env.DEMO_MODE;
  } else {
    process.env.DEMO_MODE = value;
  }
  try {
    return await fn();
  } finally {
    if (hadKey && prevValue !== undefined) {
      process.env.DEMO_MODE = prevValue;
    } else {
      delete process.env.DEMO_MODE;
    }
  }
}
