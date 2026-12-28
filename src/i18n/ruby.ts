export type RubySegment =
  | { kind: 'text'; text: string }
  | { kind: 'ruby'; base: string; reading: string };

const RUBY_TOKEN_RE = /\[([^\]|]+)\|([^\]]+)\]/g;

export function parseRubySegments(input: string): RubySegment[] {
  const segments: RubySegment[] = [];
  let cursor = 0;

  for (const match of input.matchAll(RUBY_TOKEN_RE)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      segments.push({ kind: 'text', text: input.slice(cursor, index) });
    }
    const base = match[1];
    const reading = match[2];
    if (base && reading) {
      segments.push({ kind: 'ruby', base, reading });
    }
    cursor = index + match[0].length;
  }

  if (cursor < input.length) {
    segments.push({ kind: 'text', text: input.slice(cursor) });
  }

  return segments;
}
