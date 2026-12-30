import type { Viewer } from '@/modules/identity';
import { REDACTED_EMAIL, REDACTED_VALUE } from './types';

export type DemoActionRule = 'allow' | 'deny' | 'demo_only';

/**
 * Explicit policy table for every exported admin server action.
 * Any action not listed here is denied by default when the actor is a demo admin.
 */
export const ADMIN_DEMO_POLICY = {
  changeUserRoleAction: 'deny',
  refundOrderAction: 'demo_only',
  cancelRaceDayAction: 'demo_only',
  retryFailedRefundAction: 'demo_only',
  retryDeadJobAction: 'demo_only',
  changeRaceDayStatusAction: 'demo_only',
  updateStandPricesAction: 'demo_only',
  toggleRaceDayGateAction: 'demo_only',
  saveSettingsAction: 'allow',
  createLotteryAction: 'deny',
  drawLotteryAction: 'demo_only',
  createPackageAction: 'allow',
  updatePackageAction: 'demo_only',
  setPackageDaysAction: 'demo_only',
  changePackageStatusAction: 'demo_only',
  cancelAdminResaleListingAction: 'demo_only',
  // The nightly reset does not bring race times, racecourses, horses or jockeys back, so visitors may only read them.
  updateRaceDayScheduleAction: 'deny',
  createVenueAction: 'deny',
  updateVenueAction: 'deny',
  createVenueEventAction: 'deny',
  updateVenueEventAction: 'deny',
  createHorseAction: 'deny',
  updateHorseAction: 'deny',
  createJockeyAction: 'deny',
  updateJockeyAction: 'deny',
  previewImportAction: 'deny',
  commitImportAction: 'deny',
} as const satisfies Readonly<Record<string, DemoActionRule>>;

export type DemoAdminAction = keyof typeof ADMIN_DEMO_POLICY;

export function checkDemoAdminAction(
  actor: Pick<Viewer, 'isDemo'>,
  actionName: string,
  opts: { targetIsDemo?: boolean } = {},
): 'ALLOW' | 'FORBIDDEN' {
  if (actor.isDemo !== true) return 'ALLOW';
  const rule: DemoActionRule | undefined = Object.prototype.hasOwnProperty.call(ADMIN_DEMO_POLICY, actionName)
    ? ADMIN_DEMO_POLICY[actionName as DemoAdminAction]
    : undefined;
  if (!rule || rule === 'deny') return 'FORBIDDEN';
  if (rule === 'demo_only') {
    return opts.targetIsDemo === true ? 'ALLOW' : 'FORBIDDEN';
  }
  return 'ALLOW';
}

export function maskEmailForDemoAdmin(
  email: string | null,
  targetIsDemo: boolean,
  actorIsDemo: boolean,
): string | null {
  if (email === null) return null;
  if (actorIsDemo && !targetIsDemo) return REDACTED_EMAIL;
  return email;
}

export function maskTextForDemoAdmin(
  value: string | null,
  targetIsDemo: boolean,
  actorIsDemo: boolean,
): string | null {
  if (value === null) return null;
  if (actorIsDemo && !targetIsDemo) return REDACTED_VALUE;
  return value;
}
