import type { CSSProperties } from 'react';
import {
  clampStaggerIndex,
  joinHeadingLines,
  shouldJoinWithSpace,
} from './motion-math';

export interface SplitHeadingProps {
  as?: 'h1' | 'h2' | 'h3';
  lines: readonly string[];
  id?: string;
  tabIndex?: number;
  immediate?: boolean;
  className?: string;
}

export function SplitHeading({
  as = 'h2',
  lines,
  id,
  tabIndex,
  immediate = false,
  className,
}: SplitHeadingProps) {
  const Tag = as;
  const fullText = joinHeadingLines(lines);
  const classes = className ? `rr-split-heading ${className}` : 'rr-split-heading';

  return (
    <Tag
      id={id}
      tabIndex={tabIndex}
      aria-label={fullText}
      className={classes}
      data-rr-split={immediate ? undefined : '1'}
    >
      {lines.map((line, index) => {
        const nextLine = lines[index + 1];
        const addSpace = Boolean(nextLine && shouldJoinWithSpace(line, nextLine));
        const style = { '--rr-line-index': clampStaggerIndex(index) } as CSSProperties;

        return (
          <span
            key={`${index}-${line}`}
            aria-hidden="true"
            data-space={addSpace ? '1' : undefined}
            className="rr-split-line-mask"
          >
            <span className="rr-split-line" style={style}>
              {line}
            </span>
          </span>
        );
      })}
    </Tag>
  );
}
