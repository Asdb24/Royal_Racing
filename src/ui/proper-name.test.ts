import { describe, expect, it } from 'vitest';
import { resolveProperName } from './proper-name';

describe('resolveProperName', () => {
  it('shows Japanese primary name on ja locale when available', () => {
    expect(
      resolveProperName({ nameEn: 'Tokyo Yushun', nameJa: '日本ダービー', locale: 'ja' }),
    ).toEqual({
      primary: '日本ダービー',
      primaryLang: 'ja',
      secondary: null,
      secondaryLang: null,
    });
  });

  it('falls back to English tagged lang="en" on ja locale when Japanese name is missing', () => {
    expect(
      resolveProperName({ nameEn: 'Deterministic', nameJa: null, locale: 'ja' }),
    ).toEqual({
      primary: 'Deterministic',
      primaryLang: 'en',
      secondary: null,
      secondaryLang: null,
    });
  });

  it('shows English primary with smaller Japanese secondary on en and vi locales', () => {
    expect(
      resolveProperName({ nameEn: 'Arima Kinen', nameJa: '有馬記念', locale: 'en' }),
    ).toEqual({
      primary: 'Arima Kinen',
      primaryLang: 'en',
      secondary: '有馬記念',
      secondaryLang: 'ja',
    });
    expect(
      resolveProperName({ nameEn: 'Arima Kinen', nameJa: '有馬記念', locale: 'vi' }),
    ).toEqual({
      primary: 'Arima Kinen',
      primaryLang: 'en',
      secondary: '有馬記念',
      secondaryLang: 'ja',
    });
  });

  it('omits secondary when nameJa is missing or identical to nameEn', () => {
    expect(
      resolveProperName({ nameEn: 'Deterministic', nameJa: '  ', locale: 'en' }),
    ).toEqual({
      primary: 'Deterministic',
      primaryLang: 'en',
      secondary: null,
      secondaryLang: null,
    });
    expect(
      resolveProperName({ nameEn: 'Same', nameJa: 'Same', locale: 'vi' }),
    ).toEqual({
      primary: 'Same',
      primaryLang: 'en',
      secondary: null,
      secondaryLang: null,
    });
  });
});
