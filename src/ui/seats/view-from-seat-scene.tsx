import styles from './view-from-seat.module.css';
import {
  VIEW_HEIGHT,
  VIEW_WIDTH,
  type ProjectedHorse,
  type ProjectedRoof,
  type ProjectedSeatTier,
  type SeatViewMetrics,
  type ViewForeground,
  type ViewProjection,
} from './view-geometry';

function buildTierSeatsPath(tier: ProjectedSeatTier): string {
  const pitch = tier.seatWidth + tier.seatGap;
  const count = Math.ceil(VIEW_WIDTH / pitch) + 2;
  const w = tier.seatWidth;
  const h = tier.seatHeight;
  const r = 1.6;
  const y = tier.seatTopY;
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const x = tier.offsetX - pitch + i * pitch;
    parts.push(
      `M${(x + r).toFixed(1)} ${y.toFixed(1)}h${(w - r * 2).toFixed(1)}a${r} ${r} 0 0 1 ${r} ${r}v${(h - r * 2).toFixed(1)}a${r} ${r} 0 0 1 -${r} ${r}h-${(w - r * 2).toFixed(1)}a${r} ${r} 0 0 1 -${r} -${r}v-${(h - r * 2).toFixed(1)}a${r} ${r} 0 0 1 ${r} -${r}z`,
    );
  }
  return parts.join('');
}

function ViewRoof({ roof }: { roof: ProjectedRoof }) {
  const deckBottom = Math.max(0, roof.bottomY - roof.fasciaHeight);
  const beamPath = roof.beams
    .map((b) => `M${b.xTop.toFixed(1)} 0L${b.xBottom.toFixed(1)} ${deckBottom.toFixed(1)}`)
    .join('');
  return (
    <g data-testid="view-roof" aria-hidden="true">
      <rect x="0" y="0" width={VIEW_WIDTH} height={deckBottom} fill="#143326" />
      <path d={beamPath} stroke="#255440" strokeWidth="2.4" fill="none" />
      <rect x="0" y={deckBottom} width={VIEW_WIDTH} height={roof.fasciaHeight} fill="#0D3323" />
      <line x1="0" y1={deckBottom} x2={VIEW_WIDTH} y2={deckBottom} stroke="#4C735F" strokeWidth="1" />
    </g>
  );
}

function ViewForegroundLayer({ foreground, apronBottomY }: { foreground: ViewForeground; apronBottomY: number }) {
  if (foreground.kind === 'standing') {
    return (
      <g data-testid="view-foreground-standing" aria-hidden="true">
        <line x1="0" y1={apronBottomY} x2={VIEW_WIDTH} y2={apronBottomY} stroke="#B8C4B6" strokeWidth="1" />
        <rect x="0" y={apronBottomY} width={VIEW_WIDTH} height={Math.max(0, VIEW_HEIGHT - apronBottomY)} fill="#CFD6CC" />
      </g>
    );
  }
  if (foreground.kind === 'front-rail') {
    const railTop = foreground.parapetTopY;
    const postsPath = Array.from({ length: 9 }, (_, i) => `M${16 + i * 36} ${railTop}V${railTop + 14}`).join('');
    return (
      <g data-testid="view-foreground-front-rail" aria-hidden="true">
        <rect x="0" y={railTop + 14} width={VIEW_WIDTH} height={Math.max(0, VIEW_HEIGHT - railTop - 14)} fill="#A3B3A5" />
        <rect x="0" y={railTop + 12} width={VIEW_WIDTH} height="5" fill="#DCE2D9" />
        <path d={`M0 ${railTop}H${VIEW_WIDTH}M0 ${railTop + 6.5}H${VIEW_WIDTH}`} stroke="#0D3323" strokeWidth="1.8" fill="none" />
        <path d={postsPath} stroke="#0D3323" strokeWidth="2" fill="none" />
      </g>
    );
  }
  return (
    <g data-testid="view-foreground-tiers" aria-hidden="true">
      {foreground.tiers.map((tier, idx) => (
        <g key={idx}>
          <rect x="0" y={tier.deckY} width={VIEW_WIDTH} height={tier.deckHeight + 1} fill="#DCE1D8" />
          <line x1="0" y1={tier.deckY} x2={VIEW_WIDTH} y2={tier.deckY} stroke="#6F8077" strokeWidth="0.9" />
          <path d={buildTierSeatsPath(tier)} fill={tier.shade} stroke="#3F5249" strokeWidth="0.7" />
        </g>
      ))}
    </g>
  );
}

function RunnerGlyph({ horse, discipline }: { horse: ProjectedHorse; discipline: ViewProjection['discipline'] }) {
  const transform = `translate(${horse.x.toFixed(1)} ${horse.y.toFixed(1)}) scale(${horse.scale.toFixed(3)} ${Math.abs(horse.scale).toFixed(3)})`;
  if (discipline === 'banei') {
    return (
      <g transform={transform} data-runner-kind="banei">
        <rect x="-6.6" y="-1.1" width="3.2" height="0.9" rx="0.2" fill="#525B55" stroke="#0D3323" strokeWidth="0.16" />
        <line x1="-6.6" y1="-0.2" x2="-3.2" y2="-0.2" stroke="#0D3323" strokeWidth="0.26" />
        <path d="M-3.5 -1.4L-1.8 -1.8" stroke="#0D3323" strokeWidth="0.18" />
        <path d="M-5.1 -1.1L-5.0 -3.2L-4.3 -2.6L-4.5 -1.1Z" fill={horse.silkPrimary} stroke="#0D3323" strokeWidth="0.1" />
        <circle cx="-4.8" cy="-3.6" r="0.38" fill={horse.silkCap} />
        <path d="M-2.2 -1.6Q-2.6 -2.9 -1.1 -2.9H1.1L2.2 -3.7L3.1 -3.3L2.8 -2.7L2.1 -2.5L1.6 -1.5Z" fill={horse.coat} />
        <path d="M-1.9 -1.6L-2.5 0M-1.3 -1.6L-0.9 0M1.0 -1.6L1.7 -0.2M0.6 -1.6L0.1 0" stroke={horse.coat} strokeWidth="0.44" />
      </g>
    );
  }
  if (discipline === 'harness') {
    return (
      <g transform={transform} data-runner-kind="harness">
        <circle cx="-4.4" cy="-0.8" r="0.85" fill="none" stroke="#0D3323" strokeWidth="0.22" />
        <line x1="-4.4" y1="-0.8" x2="-1.2" y2="-1.7" stroke="#0D3323" strokeWidth="0.16" />
        <path d="M-4.6 -1.6L-4.0 -3.3L-3.2 -2.7L-3.7 -1.5Z" fill={horse.silkPrimary} stroke="#0D3323" strokeWidth="0.1" />
        <circle cx="-3.8" cy="-3.7" r="0.36" fill={horse.silkCap} />
        <path d="M-1.9 -1.5Q-2.2 -2.5 -1 -2.5H.9L1.8 -3.4L2.7 -3.1L2.5 -2.6L1.9 -2.5L1.3 -1.5Z" fill={horse.coat} />
        <path d="M-1.6 -1.6L-2.3 0M-1.2 -1.6L-.7 0M1 -1.6L2 -.3M.7 -1.6L.2 0" stroke={horse.coat} strokeWidth="0.3" />
      </g>
    );
  }
  return (
    <g transform={transform} data-runner-kind="gallop">
      <path d="M-1.9 -1.5Q-2.2 -2.5 -1 -2.5H.9L1.8 -3.4L2.7 -3.1L2.5 -2.6L1.9 -2.5L1.3 -1.5Z" fill={horse.coat} />
      <path d="M-1.6 -1.6L-2.3 0M-1.2 -1.6L-.7 0M1 -1.6L2 -.3M.7 -1.6L.2 0" stroke={horse.coat} strokeWidth="0.3" />
      <path d="M-.7 -2.5L.1 -3.7L1 -3.2L.5 -2.4Z" fill={horse.silkPrimary} stroke="#0D3323" strokeWidth="0.08" />
      <circle cx=".9" cy="-3.7" r=".38" fill={horse.silkCap} />
    </g>
  );
}

export function ViewScene({
  projection,
  metrics,
  altText,
}: {
  projection: ViewProjection;
  metrics: SeatViewMetrics;
  altText: string;
}) {
  const trackTop = projection.nearInfieldBottomY;
  const trackHeight = Math.max(0, projection.trackBottomY - trackTop);

  return (
    <svg
      className={styles.viewSvg}
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      role="img"
      aria-label={altText}
      data-finish-x={metrics.finishX.toFixed(4)}
      data-track-y={metrics.trackY.toFixed(4)}
      data-row-depth={metrics.rowDepth.toFixed(2)}
      data-roof-drop={metrics.roofDrop.toFixed(2)}
      data-discipline={projection.discipline}
      data-track-shape={projection.straight ? 'straight' : 'oval'}
      data-foreground={projection.foreground.kind}
    >
      <rect width={VIEW_WIDTH} height={VIEW_HEIGHT} fill="var(--color-mist)" />
      <path d="M0 58V44Q40 34 84 42T170 39T250 43T320 36V58Z" fill="#A9BFAE" />
      <path d="M0 58V50Q60 43 130 50T320 47V58Z" fill="#7FA08A" />
      {projection.straight ? (
        <rect y={projection.farInfieldTopY} width={VIEW_WIDTH} height={Math.max(0, trackTop - projection.farInfieldTopY)} fill="#D3C4B0" />
      ) : (
        <>
          <rect y={projection.farInfieldTopY} width={VIEW_WIDTH} height={Math.max(0, projection.farInfieldBottomY - projection.farInfieldTopY)} fill="#A8C6A0" />
          <rect y={projection.farInfieldBottomY} width={VIEW_WIDTH} height={Math.max(0, trackTop - projection.farInfieldBottomY)} fill="#C6DBBD" />
        </>
      )}
      <rect y={trackTop} width={VIEW_WIDTH} height={trackHeight} fill={projection.trackColor} />
      {projection.discipline === 'banei' && (
        <g data-testid="view-banei-hills" aria-hidden="true">
          <path d={`M64 ${projection.trackBottomY}Q82 ${trackTop - 6} 100 ${projection.trackBottomY}Z`} fill="#C6B094" stroke="#8C765C" strokeWidth="0.9" />
          <path d={`M176 ${projection.trackBottomY}Q204 ${trackTop - 13} 232 ${projection.trackBottomY}Z`} fill="#C6B094" stroke="#8C765C" strokeWidth="0.9" />
        </g>
      )}
      <rect y={projection.trackBottomY} width={VIEW_WIDTH} height={Math.max(0, projection.apronBottomY - projection.trackBottomY)} fill="#E2E7DE" />
      <line x1="0" y1={projection.trackBottomY} x2={VIEW_WIDTH} y2={projection.trackBottomY} stroke="#7F8E84" strokeWidth="0.9" />
      {projection.rails.map((rail, idx) => (
        <g key={idx}>
          <path d={`M0 ${rail.topY.toFixed(1)}H${VIEW_WIDTH}`} stroke="#0D3323" strokeWidth={rail.strokeWidth} />
          <path d={rail.posts.map((p) => `M${p.x.toFixed(1)} ${p.y1.toFixed(1)}L${p.x.toFixed(1)} ${p.y2.toFixed(1)}`).join('')} stroke="#0D3323" strokeWidth={rail.postWidth} fill="none" />
        </g>
      ))}
      {projection.horses.map((horse, idx) => (
        <RunnerGlyph key={idx} horse={horse} discipline={projection.discipline} />
      ))}
      <path d={`M${projection.finishPost.x.toFixed(1)} ${projection.finishPost.railY.toFixed(1)}L${projection.finishPost.x.toFixed(1)} ${projection.finishPost.bottomY.toFixed(1)}`} stroke="#9E1B1E" strokeWidth="2.4" />
      <path d={`M${projection.finishPost.x.toFixed(1)} ${projection.finishPost.railY.toFixed(1)}L${projection.finishPost.x.toFixed(1)} ${projection.finishPost.topY.toFixed(1)}`} stroke="#0D3323" strokeWidth="2.4" />
      <circle cx={projection.finishPost.x} cy={projection.finishPost.globeY} r="5.5" fill="#9E1B1E" />
      <ViewForegroundLayer foreground={projection.foreground} apronBottomY={projection.apronBottomY} />
      {projection.roof && <ViewRoof roof={projection.roof} />}
    </svg>
  );
}
