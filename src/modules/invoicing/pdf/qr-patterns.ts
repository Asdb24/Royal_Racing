import { QR_FORMAT_BITS_M, QR_VERSION_BITS, type QrVersionSpec } from './qr-tables';

function drawFinderPattern(
  set: (r: number, c: number, dark: boolean) => void,
  top: number,
  left: number,
  size: number,
): void {
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const r = top + dr;
      const c = left + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const dark =
        inBox &&
        (dr === 0 ||
          dr === 6 ||
          dc === 0 ||
          dc === 6 ||
          (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      set(r, c, dark);
    }
  }
}

export function drawFunctionPatterns(
  modules: Uint8Array,
  reserved: Uint8Array,
  spec: QrVersionSpec,
  size: number,
): void {
  const set = (r: number, c: number, dark: boolean) => {
    const idx = r * size + c;
    modules[idx] = dark ? 1 : 0;
    reserved[idx] = 1;
  };
  drawFinderPattern(set, 0, 0, size);
  drawFinderPattern(set, 0, size - 7, size);
  drawFinderPattern(set, size - 7, 0, size);
  for (let i = 8; i < size - 8; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const r of spec.alignmentCenters) {
    for (const c of spec.alignmentCenters) {
      if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8)) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) reserved[8 * size + i] = 1;
    if (i !== 6) reserved[i * size + 8] = 1;
  }
  for (let i = 0; i < 8; i += 1) {
    reserved[8 * size + (size - 1 - i)] = 1;
    reserved[(size - 1 - i) * size + 8] = 1;
  }
  set(4 * spec.version + 9, 8, true);
  const vBits = QR_VERSION_BITS[spec.version];
  if (vBits !== undefined) {
    for (let i = 0; i < 18; i += 1) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      set(a, b, bit);
      set(b, a, bit);
    }
  }
}

export function placeDataBits(
  modules: Uint8Array,
  reserved: Uint8Array,
  codewords: Uint8Array,
  size: number,
): void {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        const idx = r * size + c;
        if (reserved[idx] === 1) continue;
        const bit =
          bitIdx < totalBits
            ? ((codewords[bitIdx >>> 3] ?? 0) >>> (7 - (bitIdx & 7))) & 1
            : 0;
        modules[idx] = bit;
        bitIdx += 1;
      }
    }
  }
}

export function maskBit(mask: number, r: number, c: number): boolean {
  if (mask === 0) return (r + c) % 2 === 0;
  if (mask === 1) return r % 2 === 0;
  if (mask === 2) return c % 3 === 0;
  if (mask === 3) return (r + c) % 3 === 0;
  if (mask === 4) return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
  if (mask === 5) return ((r * c) % 2) + ((r * c) % 3) === 0;
  if (mask === 6) return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
  return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
}

export function writeFormatBits(modules: Uint8Array, mask: number, size: number): void {
  const bits = QR_FORMAT_BITS_M[mask] ?? 0;
  const set = (r: number, c: number, i: number) => {
    modules[r * size + c] = (bits >>> i) & 1;
  };
  for (let i = 0; i <= 5; i += 1) set(8, i, 14 - i);
  set(8, 7, 8);
  set(8, 8, 7);
  set(7, 8, 6);
  for (let i = 9; i <= 14; i += 1) set(14 - i, 8, 14 - i);
  for (let i = 0; i <= 6; i += 1) set(size - 1 - i, 8, 14 - i);
  for (let i = 7; i <= 14; i += 1) set(8, size - 15 + i, 14 - i);
}

function lineRunPenalty(modules: Uint8Array, size: number, vertical: boolean): number {
  let score = 0;
  for (let a = 0; a < size; a += 1) {
    let run = 1;
    let prev = modules[vertical ? a : a * size] ?? 0;
    for (let b = 1; b < size; b += 1) {
      const cur = modules[vertical ? b * size + a : a * size + b] ?? 0;
      if (cur === prev) run += 1;
      else {
        if (run >= 5) score += run - 2;
        prev = cur;
        run = 1;
      }
    }
    if (run >= 5) score += run - 2;
  }
  return score;
}

function matchesFinderLike(modules: Uint8Array, idx: (i: number) => number, size: number): boolean {
  const a = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const b = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  let matchA = true;
  let matchB = true;
  for (let k = 0; k < 11; k += 1) {
    const pos = idx(k);
    const val = pos >= 0 && pos < size * size ? (modules[pos] ?? 0) : -1;
    if (val !== a[k]) matchA = false;
    if (val !== b[k]) matchB = false;
  }
  return matchA || matchB;
}

export function penaltyScore(modules: Uint8Array, size: number): number {
  let score = lineRunPenalty(modules, size, false) + lineRunPenalty(modules, size, true);
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const v = modules[r * size + c] ?? 0;
      darkCount += v;
      if (r + 1 < size && c + 1 < size) {
        const sum = v + (modules[r * size + c + 1] ?? 0) + (modules[(r + 1) * size + c] ?? 0) + (modules[(r + 1) * size + c + 1] ?? 0);
        if (sum === 0 || sum === 4) score += 3;
      }
      if (c + 10 < size && matchesFinderLike(modules, (k) => r * size + c + k, size)) score += 40;
      if (r + 10 < size && matchesFinderLike(modules, (k) => (r + k) * size + c, size)) score += 40;
    }
  }
  const balance = Math.abs(darkCount * 20 - size * size * 10);
  return score + Math.floor(balance / (size * size)) * 10;
}
