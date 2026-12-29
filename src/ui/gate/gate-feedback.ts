'use client';

const SOUND_KEY = 'rr_gate_sound';
const VIBRATE_KEY = 'rr_gate_vibrate';

export function readGatePref(key: 'sound' | 'vibrate', fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key === 'sound' ? SOUND_KEY : VIBRATE_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

export function writeGatePref(key: 'sound' | 'vibrate', value: boolean): void {
  try {
    window.localStorage.setItem(key === 'sound' ? SOUND_KEY : VIBRATE_KEY, value ? '1' : '0');
  } catch {
    // Storage may be unavailable in private browsing.
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak: number,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
  gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + startOffset + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.02);
}

export function triggerGateFeedback(
  kind: 'admitted' | 'rejected' | 'network',
  prefs: { sound: boolean; vibrate: boolean },
): void {
  if (prefs.vibrate && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(kind === 'admitted' ? 70 : [90, 60, 140]);
    } catch {
      // Vibration can fail on unsupported hardware.
    }
  }
  if (!prefs.sound || typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    if (kind === 'admitted') {
      playTone(ctx, 880, 0, 0.14, 0.18);
    } else {
      playTone(ctx, 260, 0, 0.12, 0.2);
      playTone(ctx, 210, 0.16, 0.16, 0.2);
    }
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 600);
  } catch {
    // Audio playback may be blocked until user interaction.
  }
}
