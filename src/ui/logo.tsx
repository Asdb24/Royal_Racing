type LogoAccessibilityProps =
  | { decorative: true; title?: never }
  | { decorative?: false; title: string };

export type LogoProps = {
  size?: number;
  onDark?: boolean;
  className?: string;
} & LogoAccessibilityProps;

export function Logo({
  size = 32,
  title,
  onDark = false,
  decorative = false,
  className,
}: LogoProps) {
  const width = Math.round((size * 64) / 42);

  return (
    <svg
      width={width}
      height={size}
      viewBox="0 0 64 42"
      fill="none"
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      className={className}
    >
      {decorative ? null : <title>{title}</title>}
      {onDark ? (
        <rect x="2" y="2" width="60" height="38" rx="19" fill="white" />
      ) : null}
      <rect x="4" y="4" width="56" height="34" rx="17" fill="var(--color-turf)" />
      <rect
        x="11"
        y="11"
        width="42"
        height="20"
        rx="10"
        fill="var(--color-pick)"
        stroke="white"
        strokeWidth="2.5"
      />
      <rect x="39" y="2" width="4" height="10" rx="1" fill="var(--color-finish)" />
    </svg>
  );
}
