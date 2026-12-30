import type { Viewer } from '@/modules/identity';

export type DemoResaleRule = 'same_realm';

export const RESALE_DEMO_POLICY = {
  createResaleListing: 'same_realm',
  withdrawResaleListing: 'same_realm',
  holdResaleListing: 'same_realm',
  listUserResaleListings: 'same_realm',
} as const satisfies Readonly<Record<string, DemoResaleRule>>;

export type DemoResaleAction = keyof typeof RESALE_DEMO_POLICY;

export function checkDemoResaleAction(
  actor: Pick<Viewer, 'isDemo'>,
  actionName: DemoResaleAction,
  opts: { targetIsDemo: boolean },
): 'ALLOW' | 'FORBIDDEN' {
  const rule = RESALE_DEMO_POLICY[actionName];
  if (rule === 'same_realm') {
    return Boolean(actor.isDemo) === Boolean(opts.targetIsDemo) ? 'ALLOW' : 'FORBIDDEN';
  }
  return 'FORBIDDEN';
}
