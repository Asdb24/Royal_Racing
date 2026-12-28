import type { Locale } from '@/i18n/routing';

export const MAX_SCROLL_SCENE_VH = 250;
export const MIN_SCROLL_SCENE_VH = 140;
export const DEFAULT_SCROLL_SCENE_VH = 220;
export const MAX_PARALLAX_PX = 40;
export const DEFAULT_PARALLAX_PX = 24;
export const MAX_STAGGER_ITEMS = 6;
export const SCENE_INTRO_END = 0.22;

const CJK_CHAR_RE = /[\u3000-\u9FFF\uF900-\uFAFF]/;

export function clampScrollSceneHeight(vh?: number): number {
  if (typeof vh !== 'number' || !Number.isFinite(vh)) {
    return DEFAULT_SCROLL_SCENE_VH;
  }
  return Math.min(MAX_SCROLL_SCENE_VH, Math.max(MIN_SCROLL_SCENE_VH, Math.round(vh)));
}

export function computeScrollProgress(
  sceneTop: number,
  sceneHeight: number,
  viewportHeight: number,
): number {
  const travel = sceneHeight - viewportHeight;
  if (!Number.isFinite(travel) || travel <= 0) {
    return 1;
  }
  const raw = -sceneTop / travel;
  if (!Number.isFinite(raw)) return 0;
  return Math.min(1, Math.max(0, raw));
}

export function resolveActiveStep(progress: number, stepCount: number): number {
  if (stepCount <= 0 || !Number.isFinite(progress)) return -1;
  if (progress < SCENE_INTRO_END) return -1;
  const normalized = (Math.min(1, progress) - SCENE_INTRO_END) / (1 - SCENE_INTRO_END);
  return Math.min(stepCount - 1, Math.max(0, Math.floor(normalized * stepCount)));
}

export function clampParallaxOffset(offset?: number): number {
  if (typeof offset !== 'number' || !Number.isFinite(offset)) {
    return DEFAULT_PARALLAX_PX;
  }
  return Math.min(MAX_PARALLAX_PX, Math.max(-MAX_PARALLAX_PX, Math.round(offset)));
}

export function clampStaggerIndex(index: number): number {
  if (!Number.isFinite(index) || index <= 0) return 0;
  return Math.min(MAX_STAGGER_ITEMS - 1, Math.floor(index));
}

export function shouldJoinWithSpace(prev: string, next: string): boolean {
  const prevEnd = prev.trimEnd().slice(-1);
  const nextStart = next.trimStart().slice(0, 1);
  if (!prevEnd || !nextStart) return false;
  if (CJK_CHAR_RE.test(prevEnd) || CJK_CHAR_RE.test(nextStart)) return false;
  return true;
}

export function joinHeadingLines(lines: readonly string[]): string {
  let out = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (out && shouldJoinWithSpace(out, line)) {
      out += ' ';
    }
    out += line;
  }
  return out;
}

const NUMBER_FORMAT_LOCALES: Record<Locale, string> = {
  en: 'en-US',
  ja: 'ja-JP',
  vi: 'vi-VN',
};

export function formatCountUpValue(
  value: number,
  locale: Locale,
  format: 'number' | 'year' = 'number',
  prefix = '',
  suffix = '',
): string {
  const rounded = Math.round(value);
  const core =
    format === 'year'
      ? String(rounded)
      : new Intl.NumberFormat(NUMBER_FORMAT_LOCALES[locale]).format(rounded);
  return `${prefix}${core}${suffix}`;
}
