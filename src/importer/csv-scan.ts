export interface RecordScanResult {
  starts: number[];
  unclosedQuoteLine: number | null;
  invalidQuoteLine: number | null;
}

interface ScanState {
  starts: number[];
  line: number;
  atRecordStart: boolean;
  atFieldStart: boolean;
  inQuotes: boolean;
  justClosedQuote: boolean;
  quoteOpenLine: number | null;
  invalidQuoteLine: number | null;
}

function advanceNewline(text: string, index: number, ch: string, state: ScanState): number {
  state.line++;
  if (ch === '\r' && text[index + 1] === '\n') {
    return index + 1;
  }
  return index;
}

function isHorizontalSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t';
}

function findUnquotedBlankLineEnd(text: string, start: number): number | null {
  let i = start;
  while (i < text.length && isHorizontalSpace(text[i]!)) {
    i++;
  }
  if (i === start) return null;
  if (i === text.length || text[i] === '\r' || text[i] === '\n') {
    return i;
  }
  return null;
}

/**
 * Removes spaces/tabs on unquoted whitespace-only lines while keeping exact line
 * endings intact so physical line numbers remain identical for error reporting.
 */
export function stripUnquotedBlankLines(text: string): string {
  const bom = text.charCodeAt(0) === 0xfeff ? '\uFEFF' : '';
  const startIdx = bom.length;
  let out = bom;
  let inQuotes = false;
  let atLineStart = true;

  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i]!;
    if (!inQuotes && atLineStart) {
      const blankEnd = findUnquotedBlankLineEnd(text, i);
      if (blankEnd !== null) {
        i = blankEnd;
        if (i >= text.length) break;
        const nl = text[i]!;
        if (nl === '\r' && text[i + 1] === '\n') {
          out += '\r\n';
          i++;
        } else {
          out += nl;
        }
        continue;
      }
      atLineStart = false;
    }

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          out += '""';
          i++;
          continue;
        }
        inQuotes = false;
      }
      out += ch;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        out += '\r\n';
        i++;
      } else {
        out += ch;
      }
      atLineStart = true;
      continue;
    }
    out += ch;
  }
  return out;
}

function stepScan(text: string, index: number, state: ScanState): number {
  const ch = text[index]!;

  if (state.atRecordStart && !state.inQuotes) {
    if (ch === '\r' || ch === '\n') {
      return advanceNewline(text, index, ch, state);
    }
    const blankEnd = findUnquotedBlankLineEnd(text, index);
    if (blankEnd !== null) {
      return blankEnd - 1;
    }
    state.starts.push(state.line);
    state.atRecordStart = false;
    state.atFieldStart = true;
    state.justClosedQuote = false;
  }

  if (state.inQuotes) {
    if (ch === '"') {
      if (text[index + 1] === '"') return index + 1;
      state.inQuotes = false;
      state.quoteOpenLine = null;
      state.justClosedQuote = true;
    } else if (ch === '\r' || ch === '\n') {
      return advanceNewline(text, index, ch, state);
    }
    return index;
  }

  if (state.justClosedQuote) {
    if (ch !== ',' && ch !== '\r' && ch !== '\n' && state.invalidQuoteLine === null) {
      state.invalidQuoteLine = state.line;
    }
    state.justClosedQuote = false;
  }

  if (ch === '"') {
    if (state.atFieldStart) {
      state.inQuotes = true;
      state.quoteOpenLine = state.line;
    } else if (state.invalidQuoteLine === null) {
      state.invalidQuoteLine = state.line;
    }
    state.atFieldStart = false;
  } else if (ch === ',') {
    state.atFieldStart = true;
  } else if (ch === '\r' || ch === '\n') {
    const nextIdx = advanceNewline(text, index, ch, state);
    state.atRecordStart = true;
    state.atFieldStart = true;
    return nextIdx;
  } else {
    state.atFieldStart = false;
  }
  return index;
}

/**
 * Scans raw CSV text (without mutating line endings) to determine the 1-based
 * physical starting line number of every non-empty RFC 4180 record, plus the
 * starting line of an unclosed or invalid quote if any.
 */
export function scanRecordLines(text: string): RecordScanResult {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const state: ScanState = {
    starts: [],
    line: 1,
    atRecordStart: true,
    atFieldStart: true,
    inQuotes: false,
    justClosedQuote: false,
    quoteOpenLine: null,
    invalidQuoteLine: null,
  };

  for (let i = start; i < text.length; i++) {
    i = stepScan(text, i, state);
  }

  return {
    starts: state.starts,
    unclosedQuoteLine: state.inQuotes ? state.quoteOpenLine : null,
    invalidQuoteLine: state.invalidQuoteLine,
  };
}
