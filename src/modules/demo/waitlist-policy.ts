import type { Viewer } from '@/modules/identity';

export type DemoWaitlistRule = 'same_realm';

export const WAITLIST_DEMO_POLICY = {
  joinWaitlist: 'same_realm',
  leaveWaitlist: 'same_realm',
  claimWaitlistOffer: 'same_realm',
  listUserWaitlist: 'same_realm',
} as const satisfies Readonly<Record<string, DemoWaitlistRule>>;

export type DemoWaitlistAction = keyof typeof WAITLIST_DEMO_POLICY;

export function checkDemoWaitlistAction(
  actor: Pick<Viewer, 'isDemo'>,
  actionName: DemoWaitlistAction,
  opts: { targetIsDemo: boolean },
): 'ALLOW' | 'FORBIDDEN' {
  const rule = WAITLIST_DEMO_POLICY[actionName];
  if (rule !== 'same_realm') return 'FORBIDDEN';
  return Boolean(actor.isDemo) === Boolean(opts.targetIsDemo) ? 'ALLOW' : 'FORBIDDEN';
}
