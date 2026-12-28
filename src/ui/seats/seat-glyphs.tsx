import type { SeatState, SeatType } from './types';

function WheelchairMark({ color }: { color: string }) {
  return (
    <g
      fill="none"
      stroke={color}
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="-1" cy="-5.2" r="1.2" fill={color} stroke="none" />
      <path d="M-1 -3.4V0.6H3.1L4.6 4.2" />
      <path d="M-1 -1.1H2.3" />
      <path d="M-1.9 0.2A3.6 3.6 0 1 0 2.3 3.9" />
    </g>
  );
}

function CompanionMark({ color }: { color: string }) {
  return (
    <g
      fill="none"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="-1.5" cy="-3.2" r="1.8" />
      <path d="M-5.2 4.8C-5.2 2 -3.6 0.6 -1.5 0.6C0.6 0.6 2.2 2 2.2 4.8" />
      <path d="M4.2 -3.2V1.6M1.8 -0.8H6.6" />
    </g>
  );
}

function ClockMark({ color }: { color: string }) {
  return (
    <g
      fill="none"
      stroke={color}
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="0" cy="0" r="5.2" />
      <path d="M0 -3V0.3L2.2 1.8" />
    </g>
  );
}

function SoldMark({ color }: { color: string }) {
  return (
    <path
      d="M-4.2 -4.2L4.2 4.2M4.2 -4.2L-4.2 4.2"
      fill="none"
      stroke={color}
      strokeWidth="1.65"
      strokeLinecap="round"
      aria-hidden="true"
    />
  );
}

function CheckMark({ color }: { color: string }) {
  return (
    <path
      d="M-5 0.4L-1.4 4L5.2 -4.2"
      fill="none"
      stroke={color}
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    />
  );
}

export interface SeatGlyphProps {
  state: SeatState;
  type: SeatType;
  bgClassName?: string;
}

export function SeatGlyph({ state, type, bgClassName }: SeatGlyphProps) {
  const isWheelchair = type === 'wheelchair';
  const isCompanion = type === 'companion';
  const rx = isCompanion ? 7 : 4;
  const isSelected = state === 'mine';
  const isHeld = state === 'held';
  const isSold = state === 'sold';

  let fill = 'var(--color-surface)';
  let stroke = isWheelchair || isCompanion ? 'var(--color-turf)' : 'var(--color-ink)';
  let strokeWidth = isWheelchair || isCompanion ? 1.9 : 1.3;
  let dashArray: string | undefined;

  if (isSelected) {
    fill = isWheelchair || isCompanion ? 'var(--color-turf)' : 'var(--color-ink)';
    stroke = fill;
  } else if (isHeld) {
    fill = 'var(--color-mist)';
    stroke = 'var(--color-muted)';
    strokeWidth = 1.45;
    dashArray = '3.2 2';
  } else if (isSold) {
    fill = 'var(--color-mist)';
    stroke = 'var(--color-field)';
    strokeWidth = 1.1;
  }

  return (
    <>
      <rect
        className={bgClassName}
        x="-10.5"
        y="-10.5"
        width="21"
        height="21"
        rx={rx}
        fill={fill}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={dashArray}
      />
      {isSelected && isWheelchair && <WheelchairMark color="var(--color-paper)" />}
      {isSelected && isCompanion && <CheckMark color="var(--color-paper)" />}
      {isSelected && !isWheelchair && !isCompanion && <CheckMark color="var(--color-paper)" />}
      {!isSelected && isHeld && <ClockMark color="var(--color-muted)" />}
      {!isSelected && isSold && <SoldMark color="var(--color-field)" />}
      {state === 'free' && isWheelchair && <WheelchairMark color="var(--color-turf)" />}
      {state === 'free' && isCompanion && <CompanionMark color="var(--color-turf)" />}
    </>
  );
}

export function SeatLegendIcon({ state, type = 'standard' }: { state: SeatState; type?: SeatType }) {
  return (
    <svg viewBox="-12 -12 24 24" aria-hidden="true" width="22" height="22">
      <SeatGlyph state={state} type={type} />
    </svg>
  );
}

export function SeatChipIcon({ state, type }: { state: SeatState; type: SeatType }) {
  if (state === 'free' && type === 'standard') return null;
  return (
    <svg viewBox="-10 -10 20 20" aria-hidden="true" width="14" height="14" style={{ flexShrink: 0 }}>
      {state === 'mine' && ! (type === 'wheelchair') && <CheckMark color="currentColor" />}
      {state === 'mine' && type === 'wheelchair' && <WheelchairMark color="currentColor" />}
      {state === 'held' && <ClockMark color="currentColor" />}
      {state === 'sold' && <SoldMark color="currentColor" />}
      {state === 'free' && type === 'wheelchair' && <WheelchairMark color="currentColor" />}
      {state === 'free' && type === 'companion' && <CompanionMark color="currentColor" />}
    </svg>
  );
}
