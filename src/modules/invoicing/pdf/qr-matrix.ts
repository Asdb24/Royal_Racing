import {
  drawFunctionPatterns,
  maskBit,
  penaltyScore,
  placeDataBits,
  writeFormatBits,
} from './qr-patterns';
import { QR_M_SPECS, type QrVersionSpec } from './qr-tables';

export interface QrMatrix {
  size: number;
  version: number;
  get(row: number, col: number): boolean;
}

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255] ?? 0;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[(GF_LOG[a] ?? 0) + (GF_LOG[b] ?? 0)] ?? 0;
}

function buildGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i] ?? 1;
    for (let j = 0; j < poly.length; j += 1) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coeff, root);
    }
    poly = next;
  }
  return poly;
}

function computeEcBlock(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = buildGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = (data[i] ?? 0) ^ (rem[0] ?? 0);
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j += 1) {
      rem[j] = (rem[j] ?? 0) ^ gfMul(gen[j + 1] ?? 0, factor);
    }
  }
  return rem;
}

function encodeDataCodewords(bytes: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const bits: number[] = [];
  const push = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  const maxBits = spec.dataCodewords * 8;
  push(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(spec.dataCodewords);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) val = (val << 1) | (bits[i * 8 + b] ?? 0);
    out[i] = val;
  }
  let padToggle = true;
  for (let i = bits.length / 8; i < spec.dataCodewords; i += 1) {
    out[i] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }
  return out;
}

function interleaveCodewords(data: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.group1Blocks; i += 1) {
    const block = data.subarray(offset, offset + spec.group1Data);
    offset += spec.group1Data;
    dataBlocks.push(block);
    ecBlocks.push(computeEcBlock(block, spec.ecCodewordsPerBlock));
  }
  for (let i = 0; i < spec.group2Blocks; i += 1) {
    const block = data.subarray(offset, offset + spec.group2Data);
    offset += spec.group2Data;
    dataBlocks.push(block);
    ecBlocks.push(computeEcBlock(block, spec.ecCodewordsPerBlock));
  }
  const result: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) if (i < block.length) result.push(block[i] ?? 0);
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i += 1) {
    for (const ec of ecBlocks) result.push(ec[i] ?? 0);
  }
  return new Uint8Array(result);
}

export function encodeQrMatrix(text: string): QrMatrix {
  if (text.length === 0) throw new RangeError('QR payload must not be empty');
  const bytes = new TextEncoder().encode(text);
  const spec = QR_M_SPECS.find((s) => bytes.length <= s.maxBytes);
  if (!spec) throw new RangeError(`QR payload exceeds max capacity (${bytes.length} bytes)`);
  const size = 17 + spec.version * 4;
  const base = new Uint8Array(size * size);
  const reserved = new Uint8Array(size * size);
  drawFunctionPatterns(base, reserved, spec, size);
  const codewords = interleaveCodewords(encodeDataCodewords(bytes, spec), spec);
  placeDataBits(base, reserved, codewords, size);
  let best = base;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = base.slice();
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (reserved[r * size + c] === 0 && maskBit(mask, r, c)) {
          candidate[r * size + c] = (candidate[r * size + c] ?? 0) ^ 1;
        }
      }
    }
    writeFormatBits(candidate, mask, size);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return {
    size,
    version: spec.version,
    get(row: number, col: number): boolean {
      if (row < 0 || row >= size || col < 0 || col >= size) {
        throw new RangeError('QR index out of bounds');
      }
      return best[row * size + col] === 1;
    },
  };
}
