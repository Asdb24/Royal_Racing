import type { Locale } from '@/modules/identity';

export const REDACTED_EMAIL = '[redacted]';
export const REDACTED_VALUE = '[redacted]';

export type DemoRole = 'customer' | 'gate' | 'admin';

export type DemoSignInError =
  | 'DEMO_MODE_DISABLED'
  | 'INVALID_ROLE'
  | 'RATE_LIMITED'
  | 'TOO_MANY_SESSIONS'
  | 'TOO_MANY_SESSIONS_FOR_IP';

export interface DemoSignInInput {
  demoMode: boolean;
  role: string;
  locale: Locale;
  authSecret: string;
  siteUrl: string;
  clientIp?: string | null;
  trustedProxiesConfigured?: boolean;
  userAgent?: string | null;
  replacingDemoUserId?: string | null;
  maxRequestsPerIp?: number;
  ipWindowMs?: number;
  maxActiveSessions?: number;
  maxActiveSessionsPerIp?: number;
  sessionTtlHours?: number;
}

export interface DemoSignInSuccess {
  userId: string;
  role: DemoRole;
  sessionToken: string;
  cookieName: string;
  rawSignedCookieValue: string;
  signedCookieValue: string;
  cookieSecure: boolean;
  maxAgeSeconds: number;
  expiresAt: Date;
}

export type DemoResetError = 'DEMO_MODE_DISABLED' | 'ALREADY_RUNNING' | 'LEASE_LOST';

export interface DemoResetResult {
  deletedOrders: number;
  deletedExpiredDemoUsers: number;
  deletedStaleRealUsers: number;
  deletedDemoBallotEntries?: number;
  deletedDemoLotteries?: number;
  deletedDemoPackages?: number;
  deletedDemoRaceAlerts?: number;
  deletedDemoWaitlistEntries?: number;
  deletedDemoResaleListings?: number;
  skippedActiveCheckouts: number;
  invoiceCounterReset: boolean;
  contentRestored: boolean;
  resetAt: string;
}

export interface DemoResetOptions {
  demoMode: boolean;
  dataDir?: string | null;
  leaseSeconds?: number;
  hooks?: {
    onStep?: (step: string) => Promise<void>;
  };
}
