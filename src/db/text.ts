export function normalizeSearchText(value: string): string {
  return value.replaceAll('\u0000', '').normalize('NFKC').replace(/\s+/g, ' ').trim();
}
