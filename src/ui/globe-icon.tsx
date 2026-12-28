export function GlobeIcon({ className }: { className?: string }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ? `rr-lang-globe shrink-0 ${className}` : 'rr-lang-globe shrink-0'}
    >
      <circle cx="12" cy="12" r="9.5" />
      <ellipse cx="12" cy="12" rx="4.2" ry="9.5" />
      <path d="M2.8 12H21.2" />
      <path d="M4.6 7.5H19.4" />
      <path d="M4.6 16.5H19.4" />
    </svg>
  );
}
