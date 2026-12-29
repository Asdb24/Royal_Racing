export function getRootErrorMessage(err: unknown): string {
  const seen = new Set<unknown>();
  let current: unknown = err;
  let lastMessage = '';

  while (current !== undefined && current !== null && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error) {
      if (current.message.trim().length > 0) {
        lastMessage = current.message;
      }
      current = current.cause;
    } else if (typeof current === 'string') {
      if (current.trim().length > 0) {
        lastMessage = current;
      }
      break;
    } else {
      break;
    }
  }

  if (lastMessage.length > 0) {
    return lastMessage;
  }
  return String(err);
}

export function getPgErrorCode(err: unknown): string | null {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current !== undefined && current !== null && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const rec = current as { code?: unknown; cause?: unknown };
    if (typeof rec.code === 'string' && /^[0-9A-Z]{5}$/.test(rec.code)) {
      return rec.code;
    }
    current = rec.cause;
  }
  return null;
}
