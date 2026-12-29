function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => valuesEqual(item, b[idx]));
  }
  return false;
}

export function computeChangedFields<T extends Record<string, unknown>>(
  before: T,
  after: T,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const diffBefore: Record<string, unknown> = {};
  const diffAfter: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (!valuesEqual(before[key], after[key])) {
      diffBefore[key] = before[key];
      diffAfter[key] = after[key];
    }
  }
  return { before: diffBefore, after: diffAfter };
}

export function clampPage(total: number, pageSize: number, rawPage?: number): { page: number; pages: number; offset: number } {
  if (total === 0) return { page: 1, pages: 1, offset: 0 };
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = rawPage && Number.isInteger(rawPage) && rawPage >= 1 ? Math.min(rawPage, pages) : 1;
  return { page, pages, offset: (page - 1) * pageSize };
}
