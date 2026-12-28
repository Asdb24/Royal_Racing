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
