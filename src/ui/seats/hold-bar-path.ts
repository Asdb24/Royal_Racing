export function isHoldBarHiddenPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const clean = pathname.split(/[?#]/, 1)[0] ?? '';
  const normalized = clean.replace(/^\/(?:en|ja|vi)(?=\/|$)/, '') || '/';
  return (
    normalized === '/admin' ||
    normalized.startsWith('/admin/') ||
    normalized === '/pay' ||
    normalized.startsWith('/pay/') ||
    normalized === '/checkout' ||
    normalized.startsWith('/checkout/')
  );
}
