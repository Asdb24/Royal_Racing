import { VIEW_HEIGHT, VIEW_WIDTH, type ProjectedRoof, type ProjectedSeatTier, type ViewForeground } from './view-geometry';

export function buildRoof(roofDrop: number, cameraX: number): ProjectedRoof | null {
  if (roofDrop <= 1) return null;
  const vanishX = VIEW_WIDTH / 2 - cameraX * 2;
  const beams = [-140, -70, 0, 70, 140].map((dx) => ({
    xTop: vanishX + dx * 1.45,
    xBottom: vanishX + dx * 0.9,
  }));
  return { bottomY: Math.min(54, roofDrop), fasciaHeight: 5.5, beams };
}

export function buildForeground(
  apronBottomY: number,
  rowDepth: number,
  standingFactor: number,
  cameraX: number,
): ViewForeground {
  if (standingFactor > 0.5) return { kind: 'standing', parapetTopY: VIEW_HEIGHT, tiers: [] };
  if (rowDepth < 0.5) return { kind: 'front-rail', parapetTopY: Math.max(apronBottomY + 14, 168), tiers: [] };
  const tierCount = Math.min(5, Math.max(1, Math.round(rowDepth * 0.65)));
  const span = Math.max(24, VIEW_HEIGHT - apronBottomY);
  const shades = ['#C9D2C8', '#B8C4B8', '#A5B4A7', '#8EA192', '#738979'];
  const tiers: ProjectedSeatTier[] = [];
  let cursorY = apronBottomY;
  const weightSum = (tierCount * (tierCount + 1)) / 2;
  for (let i = 0; i < tierCount; i += 1) {
    const deckHeight = (span * (i + 1)) / weightSum;
    const seatHeight = Math.max(5, deckHeight * 0.56);
    const seatWidth = 11 + i * 3.6;
    const seatGap = 3.2 + i * 1.1;
    tiers.push({
      deckY: cursorY,
      deckHeight,
      seatTopY: cursorY + deckHeight - seatHeight - 1,
      seatHeight,
      seatWidth,
      seatGap,
      offsetX: ((-cameraX * (1.2 + i * 0.4)) % (seatWidth + seatGap)),
      shade: shades[Math.min(shades.length - 1, i)] ?? '#8EA192',
    });
    cursorY += deckHeight;
  }
  return { kind: 'tiers', parapetTopY: apronBottomY, tiers };
}
