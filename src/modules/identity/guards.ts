export type Role = 'customer' | 'gate' | 'admin';
export type DemoKind = 'customer' | 'gate' | 'admin';
export type Locale = 'en' | 'ja' | 'vi';

export type Result<T, E> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export interface Viewer {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: Role;
  locale: Locale;
  isDemo?: boolean;
  demoKind?: DemoKind | null;
}

export function requireRole(
  viewer: Viewer | null,
  ...roles: Role[]
): Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'> {
  if (!viewer) {
    return { ok: false, error: 'UNAUTHENTICATED' };
  }
  if (!roles.includes(viewer.role)) {
    return { ok: false, error: 'FORBIDDEN' };
  }
  return { ok: true, value: viewer };
}
