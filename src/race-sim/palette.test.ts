import { expect, it } from 'vitest';
import { COATS, RUNNER_COLORS, SURFACES } from './index';

it('exports expected surface, runner color, and coat palettes', () => {
  expect(SURFACES.dirt).toEqual({ a: '#B08257', b: '#A4774D', dust: '120,80,44' });
  expect(SURFACES.turf).toEqual({ a: '#83C47A', b: '#93D08A', dust: '92,70,38' });

  expect(RUNNER_COLORS.US).toHaveLength(8);
  expect(RUNNER_COLORS.JP).toHaveLength(8);
  expect(RUNNER_COLORS.US[0]).toEqual(['#D7263D', '#fff']);
  expect(RUNNER_COLORS.JP[0]).toEqual(['#FFFFFF', '#15193B']);
  expect(RUNNER_COLORS.JP[1]).toEqual(['#17181C', '#fff']);
  expect(RUNNER_COLORS.US[5]).toEqual(['#17181C', '#FFD23F']);

  expect(COATS).toEqual([
    '#8A4320',
    '#5B321C',
    '#7A4526',
    '#2E1D14',
    '#8F8478',
    '#6A3A1F',
    '#94592F',
    '#4A2A1A',
  ]);
});
