export { createAuth, type AuthDeps, type AuthInstance } from './auth';
export {
  DUPLICATE_NOTICE_MAX,
  DUPLICATE_NOTICE_WINDOW_MS,
  equalizePasswordTiming,
  handleDuplicateSignUp,
  type DuplicateSignUpDeps,
  type DuplicateSignUpInput,
} from './duplicate-signup';
export { requireRole, type DemoKind, type Locale, type Result, type Role, type Viewer } from './guards';
export { consumeIpQuota, consumeQuota, consumeQuotaWithWindow } from './rate-limit';
export {
  getSharedAuth,
  getViewer,
  registerAuthBackground,
  type GetViewerOptions,
} from './runtime';
export { safeNext } from './safe-next';
