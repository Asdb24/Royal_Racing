import { LogoRail } from '@/ui/logo-rail';

type LogoAccessibilityProps =
  | { decorative: true; title?: never }
  | { decorative?: false; title: string };

export type LogoProps = {
  size?: number;
  className?: string;
} & LogoAccessibilityProps;

export function Logo({
  size = 27,
  title,
  decorative = false,
  className,
}: LogoProps) {
  const width = Math.round((size * 46) / 27);

  return (
    <svg
      width={width}
      height={size}
      viewBox="0 0 46 27"
      fill="none"
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      className={className}
    >
      {decorative ? null : <title>{title}</title>}
      <rect
        x="1.2"
        y="2.2"
        width="43.6"
        height="23.6"
        rx="11.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
      />
      <LogoRail />
      <path d="M31 0V9" stroke="var(--color-finish)" strokeWidth="2.6" />
    </svg>
  );
}
