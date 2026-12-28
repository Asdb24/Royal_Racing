import { describe, expect, it } from 'vitest';
import { sanitizeHexColor } from './silk';

describe('sanitizeHexColor', () => {
  it('accepts valid 3- and 6-digit hex colors', () => {
    expect(sanitizeHexColor('#FFFFFF', '#0D3323')).toBe('#FFFFFF');
    expect(sanitizeHexColor('#fff', '#0D3323')).toBe('#fff');
    expect(sanitizeHexColor('#1b4332', '#0D3323')).toBe('#1b4332');
  });

  it('falls back when color input is invalid or unsafe', () => {
    expect(sanitizeHexColor('url(#evil)', '#0D3323')).toBe('#0D3323');
    expect(sanitizeHexColor('red', '#14553A')).toBe('#14553A');
    expect(sanitizeHexColor('#12345', '#0D3323')).toBe('#0D3323');
    expect(sanitizeHexColor('', '#0D3323')).toBe('#0D3323');
  });
});
