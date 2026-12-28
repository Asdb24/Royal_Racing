export function StepStandIllustration() {
  return (
    <svg
      viewBox="0 0 180 76"
      width="180"
      height="76"
      aria-hidden="true"
      className="mb-4 block h-[76px] w-[180px]"
    >
      <path
        d="M12 24 H168"
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="1.6"
        pathLength={1}
        className="rr-draw-path rr-step-draw"
      />
      <path
        d="M12 31 H168"
        fill="none"
        stroke="var(--color-field)"
        strokeWidth="1"
        pathLength={1}
        className="rr-draw-path rr-step-draw"
      />
      <line x1="132" y1="10" x2="132" y2="34" stroke="var(--color-finish)" strokeWidth="2.5" />
      <rect x="14" y="42" width="32" height="16" rx="3" fill="var(--color-surface)" stroke="var(--color-field)" strokeWidth="1.2" />
      <rect x="52" y="42" width="46" height="16" rx="3" fill="var(--color-turf)" stroke="var(--color-ink)" strokeWidth="1.8" className="rr-step-focus" />
      <rect x="104" y="42" width="34" height="16" rx="3" fill="var(--color-surface)" stroke="var(--color-field)" strokeWidth="1.2" />
      <rect x="144" y="42" width="22" height="16" rx="3" fill="var(--color-surface)" stroke="var(--color-field)" strokeWidth="1.2" />
      <polygon points="71,38 79,38 75,32" fill="var(--color-ink)" className="rr-step-focus" />
    </svg>
  );
}

export function StepSeatIllustration() {
  const cols = [0, 1, 2, 3, 4];
  const rows = [0, 1, 2];

  return (
    <svg
      viewBox="0 0 180 76"
      width="180"
      height="76"
      aria-hidden="true"
      className="mb-4 block h-[76px] w-[180px]"
    >
      <path
        d="M78 46 L118 14 L158 24 Z"
        fill="var(--color-mist)"
        stroke="var(--color-field)"
        strokeWidth="1"
        strokeDasharray="3 3"
        className="rr-step-focus"
      />
      <path
        d="M12 16 H168"
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth="1.4"
        pathLength={1}
        className="rr-draw-path rr-step-draw"
      />
      <circle cx="138" cy="16" r="4" fill="var(--color-finish)" />
      {rows.map((row) =>
        cols.map((col) => {
          const isPicked = row === 1 && (col === 2 || col === 3);
          return (
            <rect
              key={`${row}-${col}`}
              x={20 + col * 24}
              y={26 + row * 16}
              width="18"
              height="11"
              rx="2.5"
              fill={isPicked ? 'var(--color-turf)' : 'var(--color-surface)'}
              stroke={isPicked ? 'var(--color-ink)' : 'var(--color-field)'}
              strokeWidth={isPicked ? '1.6' : '1.1'}
              className={isPicked ? 'rr-step-focus' : undefined}
            />
          );
        }),
      )}
    </svg>
  );
}

export function StepTicketIllustration() {
  return (
    <svg
      viewBox="0 0 180 76"
      width="180"
      height="76"
      aria-hidden="true"
      className="mb-4 block h-[76px] w-[180px]"
    >
      <defs>
        <clipPath id="rr-step-ticket-clip">
          <rect x="0" y="0" width="180" height="60" />
        </clipPath>
      </defs>
      <g clipPath="url(#rr-step-ticket-clip)">
        <g className="rr-step-ticket">
          <path
            d="M36 12 H144 V32 A5 5 0 0 0 144 42 V58 H36 V42 A5 5 0 0 0 36 32 Z"
            fill="var(--color-surface)"
            stroke="var(--color-ink)"
            strokeWidth="1.6"
          />
          <line x1="108" y1="16" x2="108" y2="54" stroke="var(--color-rule)" strokeWidth="1.2" strokeDasharray="3 3" />
          <line x1="48" y1="24" x2="96" y2="24" stroke="var(--color-ink)" strokeWidth="2.2" />
          <line x1="48" y1="34" x2="84" y2="34" stroke="var(--color-field)" strokeWidth="1.6" />
          <line x1="48" y1="44" x2="72" y2="44" stroke="var(--color-turf)" strokeWidth="2" />
          <g fill="var(--color-ink)" className="rr-step-focus">
            <rect x="118" y="22" width="6" height="6" />
            <rect x="128" y="22" width="6" height="6" />
            <rect x="118" y="32" width="6" height="6" />
            <rect x="124" y="28" width="4" height="4" />
            <rect x="128" y="34" width="6" height="6" />
            <rect x="118" y="42" width="6" height="6" />
          </g>
        </g>
      </g>
      <line x1="20" y1="60" x2="160" y2="60" stroke="var(--color-ink)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
