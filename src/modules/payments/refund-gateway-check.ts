import { sanitizeErrorMessage } from '@/modules/outbox';
import type { GatewayRefundResult, PaymentGateway } from './gateways';

export type RefundGatewayCheckResult =
  | { state: 'found'; result: GatewayRefundResult }
  | { state: 'not_found' }
  | { state: 'lookup_unavailable' };

async function lookUpRefund(
  gateway: Pick<PaymentGateway, 'getRefund' | 'findRefundByKey'>,
  input: { gatewayRef: string | null; chargeRef: string; key: string },
): Promise<RefundGatewayCheckResult> {
  let checked = false;
  if (input.gatewayRef && gateway.getRefund) {
    checked = true;
    const byRef = await gateway.getRefund(input.gatewayRef);
    if (byRef) return { state: 'found', result: byRef };
  }
  if (gateway.findRefundByKey) {
    checked = true;
    const byKey = await gateway.findRefundByKey({ chargeRef: input.chargeRef, key: input.key });
    if (byKey) return { state: 'found', result: byKey };
  }
  if (!checked) return { state: 'lookup_unavailable' };
  return { state: 'not_found' };
}

/** A gateway that does not answer says nothing about the refund, so nothing may be sent again yet. */
export async function inspectRefundOnGateway(
  ...args: Parameters<typeof lookUpRefund>
): Promise<RefundGatewayCheckResult> {
  try {
    return await lookUpRefund(...args);
  } catch (err) {
    console.error('Refund lookup failed:', sanitizeErrorMessage(err, []));
    return { state: 'lookup_unavailable' };
  }
}
