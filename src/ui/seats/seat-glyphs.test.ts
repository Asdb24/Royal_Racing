import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SeatChipIcon, SeatGlyph } from './seat-glyphs';

describe('seat glyphs', () => {
  it('renders a checkmark for selected standard, wheelchair, and companion seats', () => {
    for (const type of ['standard', 'wheelchair', 'companion'] as const) {
      const glyph = renderToStaticMarkup(createElement(SeatGlyph, { state: 'mine', type }));
      expect(glyph, `SeatGlyph mine/${type}`).toContain('data-glyph="check"');

      const chip = renderToStaticMarkup(createElement(SeatChipIcon, { state: 'mine', type }));
      expect(chip, `SeatChipIcon mine/${type}`).toContain('data-glyph="check"');
    }
  });

  it('keeps distinct wheelchair and companion icons when free', () => {
    const wc = renderToStaticMarkup(createElement(SeatGlyph, { state: 'free', type: 'wheelchair' }));
    const comp = renderToStaticMarkup(createElement(SeatGlyph, { state: 'free', type: 'companion' }));
    expect(wc).not.toContain('data-glyph="check"');
    expect(comp).not.toContain('data-glyph="check"');
  });
});
