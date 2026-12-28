import { describe, expect, it } from 'vitest';
import { summarizeUserAgent } from './user-agent';

describe('summarizeUserAgent', () => {
  it('identifies common desktop browsers and operating systems', () => {
    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Unknown device',
      ),
    ).toBe('Chrome · Windows');

    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
        'Unknown device',
      ),
    ).toBe('Safari · macOS');

    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
        'Unknown device',
      ),
    ).toBe('Firefox · Linux');
  });

  it('identifies Edge and mobile devices cleanly', () => {
    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        'Unknown device',
      ),
    ).toBe('Edge · Windows');

    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
        'Unknown device',
      ),
    ).toBe('Safari · iOS');
  });

  it('falls back cleanly when user-agent is empty or unrecognized', () => {
    expect(summarizeUserAgent(null, 'Browser session')).toBe('Browser session');
    expect(summarizeUserAgent('', 'Browser session')).toBe('Browser session');
    expect(summarizeUserAgent('custom-cli/1.0', 'Browser session')).toBe('Browser session');
  });
});
