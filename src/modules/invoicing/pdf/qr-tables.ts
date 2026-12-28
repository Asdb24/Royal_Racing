export interface QrVersionSpec {
  version: number;
  maxBytes: number;
  dataCodewords: number;
  ecCodewordsPerBlock: number;
  group1Blocks: number;
  group1Data: number;
  group2Blocks: number;
  group2Data: number;
  alignmentCenters: readonly number[];
}

// ISO/IEC 18004 Table 9 & Table E.1, Error Correction Level M (00)
export const QR_M_SPECS: readonly QrVersionSpec[] = [
  { version: 1, maxBytes: 14, dataCodewords: 16, ecCodewordsPerBlock: 10, group1Blocks: 1, group1Data: 16, group2Blocks: 0, group2Data: 0, alignmentCenters: [] },
  { version: 2, maxBytes: 26, dataCodewords: 28, ecCodewordsPerBlock: 16, group1Blocks: 1, group1Data: 28, group2Blocks: 0, group2Data: 0, alignmentCenters: [6, 18] },
  { version: 3, maxBytes: 42, dataCodewords: 44, ecCodewordsPerBlock: 26, group1Blocks: 1, group1Data: 44, group2Blocks: 0, group2Data: 0, alignmentCenters: [6, 22] },
  { version: 4, maxBytes: 62, dataCodewords: 64, ecCodewordsPerBlock: 18, group1Blocks: 2, group1Data: 32, group2Blocks: 0, group2Data: 0, alignmentCenters: [6, 26] },
  { version: 5, maxBytes: 84, dataCodewords: 86, ecCodewordsPerBlock: 24, group1Blocks: 2, group1Data: 43, group2Blocks: 0, group2Data: 0, alignmentCenters: [6, 30] },
  { version: 6, maxBytes: 106, dataCodewords: 108, ecCodewordsPerBlock: 16, group1Blocks: 4, group1Data: 27, group2Blocks: 0, group2Data: 0, alignmentCenters: [6, 34] },
  { version: 7, maxBytes: 122, dataCodewords: 124, ecCodewordsPerBlock: 18, group1Blocks: 4, group1Data: 31, group2Blocks: 0, group2Data: 0, alignmentCenters: [6, 22, 38] },
  { version: 8, maxBytes: 152, dataCodewords: 154, ecCodewordsPerBlock: 22, group1Blocks: 2, group1Data: 38, group2Blocks: 2, group2Data: 39, alignmentCenters: [6, 24, 42] },
  { version: 9, maxBytes: 180, dataCodewords: 182, ecCodewordsPerBlock: 22, group1Blocks: 3, group1Data: 36, group2Blocks: 2, group2Data: 37, alignmentCenters: [6, 26, 46] },
  { version: 10, maxBytes: 213, dataCodewords: 216, ecCodewordsPerBlock: 26, group1Blocks: 4, group1Data: 43, group2Blocks: 1, group2Data: 44, alignmentCenters: [6, 28, 50] },
];

// BCH(18, 6) version info bits for versions 7..10 (ISO/IEC 18004 Annex D)
export const QR_VERSION_BITS: Readonly<Record<number, number>> = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
};

// BCH(15, 5) format bits masked with 0x5412 for EC level M (00), masks 0..7
export const QR_FORMAT_BITS_M: readonly number[] = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b,
  0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];
