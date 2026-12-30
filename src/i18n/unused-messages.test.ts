import { describe, expect, it } from 'vitest';
import { findUnusedMessageKeys } from '../../scripts/find-unused-messages.mjs';

describe('unused message keys', () => {
  it('has no unused keys in the editable message groups', () => {
    const unused = findUnusedMessageKeys(process.cwd());
    expect(unused).toEqual([]);
  });
});
