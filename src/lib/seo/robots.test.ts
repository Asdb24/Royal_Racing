import { describe, expect, it } from 'vitest';
import { buildRobotsConfig } from './robots';

describe('buildRobotsConfig', () => {
  it('disallows private, account, checkout, admin, gate, demo, and api paths across all locales', () => {
    const config = buildRobotsConfig('https://royal.example/');
    expect(config.sitemap).toBe('https://royal.example/sitemap.xml');
    const rule = Array.isArray(config.rules) ? config.rules[0]! : config.rules;
    const disallow = Array.isArray(rule.disallow) ? rule.disallow : [rule.disallow];
    expect(disallow).toContain('/api/');
    for (const section of ['/admin', '/gate', '/account', '/checkout', '/orders', '/pay', '/tickets', '/demo', '/race-days', '/alerts/unsubscribe', '/sign-in', '/sign-up']) {
      expect(disallow).toContain(section);
      expect(disallow).toContain(`/ja${section}`);
      expect(disallow).toContain(`/vi${section}`);
    }
  });
});
