import { PNG } from 'pngjs';
import { rsCorrect } from './qr-rs';

export interface QrDecodeResult {
  text: string;
  version: number;
  width: number;
  height: number;
}

const EC_BLOCKS: Record<number, Array<[number, number, number]>> = {
  1: [[26, 7, 1], [44, 10, 1], [70, 15, 1], [100, 20, 1], [134, 26, 1], [172, 18, 2], [196, 20, 2], [242, 24, 2], [292, 30, 2], [346, 18, 4]],
  0: [[26, 10, 1], [44, 16, 1], [70, 26, 1], [100, 18, 2], [134, 24, 2], [172, 16, 4], [196, 18, 4], [242, 22, 4], [292, 22, 5], [346, 26, 5]],
  3: [[26, 13, 1], [44, 22, 1], [70, 18, 2], [100, 26, 2], [134, 18, 4], [172, 24, 4], [196, 18, 6], [242, 22, 6], [292, 20, 8], [346, 24, 8]],
  2: [[26, 17, 1], [44, 28, 1], [70, 22, 2], [100, 16, 4], [134, 22, 4], [172, 28, 4], [196, 26, 5], [242, 26, 6], [292, 24, 8], [346, 28, 8]],
};

const ALPHANUMERIC_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

function isDark(png: PNG, x: number, y: number): boolean {
  const ix = Math.max(0, Math.min(png.width - 1, Math.round(x)));
  const iy = Math.max(0, Math.min(png.height - 1, Math.round(y)));
  const idx = (iy * png.width + ix) * 4;
  return 0.299 * png.data[idx]! + 0.587 * png.data[idx + 1]! + 0.114 * png.data[idx + 2]! < 128;
}

function matchesFinderRatio(counts: number[]): boolean {
  const total = counts[0]! + counts[1]! + counts[2]! + counts[3]! + counts[4]!;
  if (total < 7) return false;
  const u = total / 7;
  const tol = u * 0.5;
  return (
    Math.abs(counts[0]! - u) < tol && Math.abs(counts[1]! - u) < tol &&
    Math.abs(counts[2]! - 3 * u) < tol * 2 && Math.abs(counts[3]! - u) < tol && Math.abs(counts[4]! - u) < tol
  );
}

function findQrBounds(png: PNG): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = png.width, minY = png.height, maxX = -1, maxY = -1;
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      if (isDark(png, x, y)) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX > minX && maxY > minY ? { minX, minY, maxX, maxY } : null;
}

function measureTopLeftModule(png: PNG, bounds: { minX: number; minY: number; maxX: number; maxY: number }): number | null {
  const yLimit = Math.min(bounds.maxY, bounds.minY + Math.floor((bounds.maxY - bounds.minY) / 3));
  for (let y = bounds.minY; y <= yLimit; y += 1) {
    const runs: number[] = [];
    let dark = false, count = 0;
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const d = isDark(png, x, y);
      if (d === dark) count += 1;
      else { if (count > 0 || d) runs.push(count); dark = d; count = 1; }
      if (runs.length >= 6) break;
    }
    if (count > 0) runs.push(count);
    const slice = runs[0] === 0 ? runs.slice(1, 6) : runs.slice(0, 5);
    if (slice.length === 5 && matchesFinderRatio(slice)) return slice.reduce((a, b) => a + b, 0) / 7;
  }
  return null;
}

function buildMask(pattern: number, r: number, c: number): boolean {
  const rules = [
    (r + c) % 2 === 0, r % 2 === 0, c % 3 === 0, (r + c) % 3 === 0,
    (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, ((r * c) % 2) + ((r * c) % 3) === 0,
    (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  return rules[pattern] ?? false;
}

function readFormatInfo(grid: boolean[][]): { ecLevel: number; mask: number } {
  const coords: Array<[number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let bits = 0;
  for (const [r, c] of coords) bits = (bits << 1) | (grid[r]![c]! ? 1 : 0);
  const unmasked = bits ^ 0x5412;
  let rem = unmasked;
  for (let i = 14; i >= 10; i -= 1) if (rem & (1 << i)) rem ^= 0x537 << (i - 10);
  if (rem === 0) return { ecLevel: (unmasked >> 13) & 0x3, mask: (unmasked >> 10) & 0x7 };
  const size = grid.length;
  let bits2 = 0;
  for (let r = size - 1; r >= size - 7; r -= 1) bits2 = (bits2 << 1) | (grid[r]![8]! ? 1 : 0);
  for (let c = size - 8; c < size; c += 1) bits2 = (bits2 << 1) | (grid[8]![c]! ? 1 : 0);
  const unmasked2 = bits2 ^ 0x5412;
  return { ecLevel: (unmasked2 >> 13) & 0x3, mask: (unmasked2 >> 10) & 0x7 };
}

function buildFunctionMask(size: number, version: number): boolean[][] {
  const fn = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const mark = (r0: number, c0: number, h: number, w: number) => {
    for (let r = r0; r < r0 + h; r += 1) {
      for (let c = c0; c < c0 + w; c += 1) {
        if (r >= 0 && r < size && c >= 0 && c < size) fn[r]![c] = true;
      }
    }
  };
  mark(0, 0, 9, 9); mark(0, size - 8, 9, 8); mark(size - 8, 0, 8, 9);
  for (let i = 8; i < size - 8; i += 1) { fn[6]![i] = true; fn[i]![6] = true; }
  if (version >= 2) mark(size - 9, size - 9, 5, 5);
  if (version >= 7) {
    const mid = Math.floor((6 + size - 7) / 2);
    mark(4, mid - 2, 5, 5); mark(mid - 2, 4, 5, 5); mark(mid - 2, mid - 2, 5, 5);
    mark(mid - 2, size - 9, 5, 5); mark(size - 9, mid - 2, 5, 5);
    mark(0, size - 11, 6, 3); mark(size - 11, 0, 3, 6);
  }
  return fn;
}

function extractRawCodewords(grid: boolean[][], version: number, mask: number): number[] {
  const size = grid.length;
  const fn = buildFunctionMask(size, version);
  const bits: number[] = [];
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let i = 0; i < size; i += 1) {
      const r = up ? size - 1 - i : i;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (!fn[r]![c]) bits.push(grid[r]![c]! !== buildMask(mask, r, c) ? 1 : 0);
      }
    }
    up = !up;
  }
  const codewords: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bits[i + b]!;
    codewords.push(byte);
  }
  return codewords;
}

function decodeBitStream(dataBytes: number[], version: number): string | null {
  let bitPos = 0;
  const readBits = (n: number): number => {
    let val = 0;
    for (let i = 0; i < n; i += 1) {
      const bi = bitPos >> 3;
      const bit = bi < dataBytes.length ? ((dataBytes[bi]! >> (7 - (bitPos & 7))) & 1) : 0;
      val = (val << 1) | bit;
      bitPos += 1;
    }
    return val;
  };
  const out: number[] = [];
  while (bitPos + 4 <= dataBytes.length * 8) {
    const mode = readBits(4);
    if (mode === 0) break;
    if (mode === 4) {
      const count = readBits(version <= 9 ? 8 : 16);
      for (let i = 0; i < count; i += 1) out.push(readBits(8));
    } else if (mode === 2) {
      let rem = readBits(version <= 9 ? 9 : 11);
      while (rem >= 2) {
        const pair = readBits(11);
        out.push(ALPHANUMERIC_CHARS.charCodeAt(Math.floor(pair / 45)));
        out.push(ALPHANUMERIC_CHARS.charCodeAt(pair % 45));
        rem -= 2;
      }
      if (rem === 1) out.push(ALPHANUMERIC_CHARS.charCodeAt(readBits(6)));
    } else if (mode === 1) {
      let rem = readBits(version <= 9 ? 10 : 12);
      while (rem >= 3) {
        for (const ch of String(readBits(10)).padStart(3, '0')) out.push(ch.charCodeAt(0));
        rem -= 3;
      }
      if (rem === 2) for (const ch of String(readBits(7)).padStart(2, '0')) out.push(ch.charCodeAt(0));
      else if (rem === 1) out.push(String(readBits(4)).charCodeAt(0));
    } else return null;
  }
  return Buffer.from(out).toString('utf8');
}

function deinterleaveAndCorrect(raw: number[], totalCw: number, ecPerBlock: number, blocks: number): number[] | null {
  const usable = raw.slice(0, totalCw);
  const dataTotal = totalCw - ecPerBlock * blocks;
  const shortLen = Math.floor(dataTotal / blocks);
  const shortBlocks = blocks - (dataTotal % blocks);
  const dataBlocks: number[][] = Array.from({ length: blocks }, () => []);
  const ecBlocks: number[][] = Array.from({ length: blocks }, () => []);
  let idx = 0;
  for (let i = 0; i < shortLen; i += 1) for (let b = 0; b < blocks; b += 1) dataBlocks[b]!.push(usable[idx++]!);
  for (let b = shortBlocks; b < blocks; b += 1) dataBlocks[b]!.push(usable[idx++]!);
  for (let i = 0; i < ecPerBlock; i += 1) for (let b = 0; b < blocks; b += 1) ecBlocks[b]!.push(usable[idx++]!);
  const out: number[] = [];
  for (let b = 0; b < blocks; b += 1) {
    const fixed = rsCorrect([...dataBlocks[b]!, ...ecBlocks[b]!], ecPerBlock);
    if (!fixed) return null;
    out.push(...fixed);
  }
  return out;
}

export function decodeQrFromPngBuffer(buffer: Buffer): QrDecodeResult | null {
  const png = PNG.sync.read(buffer);
  const bounds = findQrBounds(png);
  if (!bounds) return null;
  const moduleSize = measureTopLeftModule(png, bounds);
  if (!moduleSize || moduleSize <= 0.5) return null;
  const spanX = bounds.maxX - bounds.minX + 1;
  const spanY = bounds.maxY - bounds.minY + 1;
  const version = Math.max(1, Math.min(10, Math.round((Math.round(((spanX + spanY) / 2) / moduleSize) - 17) / 4)));
  const gridSize = 17 + 4 * version;
  const grid = Array.from({ length: gridSize }, (_, r) =>
    Array.from({ length: gridSize }, (_, c) =>
      isDark(png, bounds.minX + (c + 0.5) * (spanX / gridSize), bounds.minY + (r + 0.5) * (spanY / gridSize)),
    ),
  );
  const fmt = readFormatInfo(grid);
  const spec = EC_BLOCKS[fmt.ecLevel]?.[version - 1];
  if (!spec) return null;
  const dataBytes = deinterleaveAndCorrect(extractRawCodewords(grid, version, fmt.mask), spec[0], spec[1], spec[2]);
  if (!dataBytes) return null;
  const text = decodeBitStream(dataBytes, version);
  return text === null ? null : { text, version, width: png.width, height: png.height };
}
