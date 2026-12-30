import type { Role } from '@/modules/identity';
import { stripLocale } from './next-target';

const MAX_DECODE_ROUNDS = 3;

/** /en/ja/admin is redirected to /ja/admin, so every language prefix goes, not only the first. */
function stripAllLocales(pathname: string): string {
  let current = pathname;
  for (let next = stripLocale(current); next !== current; next = stripLocale(current)) current = next;
  return current;
}

/** The page an address really opens, however it is written. Null when it cannot be read. */
function readPagePath(rawPath: string): string | null {
  let pathname = rawPath.split(/[?#]/, 1)[0] ?? '/';
  try {
    for (let round = 0; round < MAX_DECODE_ROUNDS && pathname.includes('%'); round += 1) {
      pathname = decodeURIComponent(pathname);
    }
    const normalized = new URL(`http://localhost/${pathname.replace(/^\/+/, '')}`).pathname.replace(/\/{2,}/g, '/');
    return stripAllLocales(normalized);
  } catch {
    return null;
  }
}

function isIn(page: string, section: string): boolean {
  return page === section || page.startsWith(`${section}/`);
}

/** Staff pages answer "not found" to everybody else, so nobody is sent there without the role. */
export function mayOpenStaffPath(role: Role, path: string): boolean {
  const page = readPagePath(path);
  if (page === null) return false;
  if (isIn(page, '/admin')) return role === 'admin';
  if (isIn(page, '/gate')) return role === 'gate' || role === 'admin';
  return true;
}

/** A new demo session has no orders yet, so links to somebody's checkout lead nowhere. */
export function isNextAllowedForDemoRole(role: Role, path: string): boolean {
  const page = readPagePath(path);
  if (page === null) return false;
  if (isIn(page, '/checkout') || isIn(page, '/pay') || isIn(page, '/orders')) return false;
  if (isIn(page, '/tickets')) return role === 'customer';
  return mayOpenStaffPath(role, path);
}
