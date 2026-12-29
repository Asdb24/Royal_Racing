import type { GatewayRefundResult, PaymentGateway } from './gateways';

export type RefundGatewayCheckResult =
  | { state: 'found'; result: GatewayRefundResult }
  | { state: 'not_found' }
  | { state: 'lookup_unavailable' };

export async function inspectRefundOnGateway(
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
