const ANGLE_ADDR_RE = /<([^<>]+)>/;

function extractEmailAddress(raw: string): string {
  const match = ANGLE_ADDR_RE.exec(raw);
  return (match?.[1] ?? raw).trim().toLowerCase();
}

export function isSuppressedDemoEmail(rawAddress: string): boolean {
  const address = extractEmailAddress(rawAddress);
  const atIdx = address.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === address.length - 1) return false;
  const domain = address.slice(atIdx + 1).replace(/\.+$/, '');
  return domain === 'invalid' || domain.endsWith('.invalid');
}
