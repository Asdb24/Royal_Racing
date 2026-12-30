import type { Viewer } from '@/modules/identity';

export type DemoTransferRule = 'same_realm';

export const TRANSFER_DEMO_POLICY = {
  createTransfer: 'same_realm',
  acceptTransfer: 'same_realm',
  recallTransfer: 'same_realm',
  declineTransfer: 'same_realm',
  returnTransferredTicket: 'same_realm',
  previewTransferByToken: 'same_realm',
} as const satisfies Readonly<Record<string, DemoTransferRule>>;

export type DemoTransferAction = keyof typeof TRANSFER_DEMO_POLICY;

export function checkDemoTransferAction(
  actor: Pick<Viewer, 'isDemo'>,
  actionName: DemoTransferAction,
  opts: { targetIsDemo: boolean },
): 'ALLOW' | 'FORBIDDEN' {
  const rule = TRANSFER_DEMO_POLICY[actionName];
  if (rule !== 'same_realm') return 'FORBIDDEN';
  return Boolean(actor.isDemo) === Boolean(opts.targetIsDemo) ? 'ALLOW' : 'FORBIDDEN';
}
