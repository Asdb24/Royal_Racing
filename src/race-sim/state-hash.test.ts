import { expect, it } from 'vitest';
import { hashRaceSuite } from './race-fixtures';

// Intentionally updated once for Round 5: eliminated gate-position bias (deadlock-free
// homestretch lane swaps + traffic-weighted pack-standardized bend arc-drag) and balanced styles.
const EXPECTED_HASH_10 = 'c3718b5a0bdac40597e46e6fdbdc1305cec41646752fde443fa6edd4420f0cab';

it('matches the baseline bit-exact SHA-256 state hash across 10 races (2..8 runners, every 20 steps)', () => {
  expect(hashRaceSuite(10)).toBe(EXPECTED_HASH_10);
});
