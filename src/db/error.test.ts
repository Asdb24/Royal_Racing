import { describe, expect, it } from 'vitest';
import { getRootErrorMessage } from './error';

describe('getRootErrorMessage', () => {
  it('returns the message of a plain error', () => {
    expect(getRootErrorMessage(new Error('plain failure'))).toBe('plain failure');
  });

  it('unwraps a Drizzle-style error to its root cause message', () => {
    const root = new Error('simulated mid-import failure');
    const wrapped = new Error('Failed query: insert into "races" values (...)', { cause: root });
    expect(getRootErrorMessage(wrapped)).toBe('simulated mid-import failure');
  });

  it('walks multiple nested causes to the deepest non-empty message', () => {
    const root = new Error('root database error');
    const mid = new Error('middle layer', { cause: root });
    const outer = new Error('outer wrapper', { cause: mid });
    expect(getRootErrorMessage(outer)).toBe('root database error');
  });

  it('falls back to outer message when inner cause message is empty', () => {
    const outer = new Error('outer message', { cause: new Error('') });
    expect(getRootErrorMessage(outer)).toBe('outer message');
  });

  it('handles circular cause chains without hanging', () => {
    const a = new Error('cycle-a');
    const b = new Error('cycle-b', { cause: a });
    Object.defineProperty(a, 'cause', { value: b });
    expect(getRootErrorMessage(a)).toBe('cycle-b');
  });

  it('stringifies non-Error values', () => {
    expect(getRootErrorMessage('raw error text')).toBe('raw error text');
    expect(getRootErrorMessage(42)).toBe('42');
  });
});
