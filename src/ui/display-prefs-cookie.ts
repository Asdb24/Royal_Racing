export type TextSizePref = 'normal' | 'large' | 'largest';
export type ContrastPref = 'default' | 'high';
export type MotionPref = 'default' | 'off';

export interface DisplayPrefs {
  size: TextSizePref;
  contrast: ContrastPref;
  motion: MotionPref;
}

export const DISPLAY_PREFS_COOKIE = 'rr_prefs';

export const DEFAULT_DISPLAY_PREFS: DisplayPrefs = {
  size: 'normal',
  contrast: 'default',
  motion: 'default',
};

const VALID_SIZES = new Set<TextSizePref>(['normal', 'large', 'largest']);
const VALID_CONTRAST = new Set<ContrastPref>(['default', 'high']);
const VALID_MOTION = new Set<MotionPref>(['default', 'off']);

export function parseDisplayPrefsCookie(raw: string | undefined): DisplayPrefs {
  if (!raw) {
    return { ...DEFAULT_DISPLAY_PREFS };
  }

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return { ...DEFAULT_DISPLAY_PREFS };
  }

  const params = new URLSearchParams(decoded);
  const size = params.getAll('size').at(-1) ?? null;
  const contrast = params.getAll('contrast').at(-1) ?? null;
  const motion = params.getAll('motion').at(-1) ?? null;

  return {
    size: VALID_SIZES.has(size as TextSizePref)
      ? (size as TextSizePref)
      : DEFAULT_DISPLAY_PREFS.size,
    contrast: VALID_CONTRAST.has(contrast as ContrastPref)
      ? (contrast as ContrastPref)
      : DEFAULT_DISPLAY_PREFS.contrast,
    motion: VALID_MOTION.has(motion as MotionPref)
      ? (motion as MotionPref)
      : DEFAULT_DISPLAY_PREFS.motion,
  };
}

export function serializeDisplayPrefsCookie(prefs: DisplayPrefs): string {
  const params = new URLSearchParams();
  params.set('size', prefs.size);
  params.set('contrast', prefs.contrast);
  params.set('motion', prefs.motion);
  return params.toString();
}
