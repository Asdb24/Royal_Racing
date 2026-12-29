export function GateResultIcon({
  kind,
}: {
  kind: 'ADMITTED' | 'ALREADY_USED' | 'WRONG_DAY' | 'INVALID' | 'NETWORK_ERROR' | 'AUTH_ERROR';
}) {
  const cls = 'h-14 w-14 shrink-0';
  if (kind === 'ADMITTED') {
    return (
      <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" />
        <path d="M8 12.4l2.8 2.8L16.5 9.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === 'ALREADY_USED') {
    return (
      <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" />
        <path d="M5.5 5.5l13 13" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'WRONG_DAY') {
    return (
      <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M3 9.5h18M8 3v4M16 3v4M12 13v3.5M12 18.8v.2" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'NETWORK_ERROR') {
    return (
      <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
        <path d="M2 8.5a15.5 15.5 0 0 1 20 0M5.5 12.5a10.5 10.5 0 0 1 13 0M9 16.5a5.5 5.5 0 0 1 6 0M12 20h.01" strokeLinecap="round" />
        <path d="M4 4l16 16" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path d="M8.2 3h7.6L21 8.2v7.6L15.8 21H8.2L3 15.8V8.2z" strokeLinejoin="round" />
      <path d="M9 9l6 6M15 9l-6 6" strokeLinecap="round" />
    </svg>
  );
}
