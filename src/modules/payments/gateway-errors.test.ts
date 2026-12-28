import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { GatewayUnavailableError, isGatewayUnavailableError } from './gateway-errors';

describe('isGatewayUnavailableError', () => {
  it('classifies GatewayUnavailableError and retryable Stripe errors as unavailable', () => {
    expect(isGatewayUnavailableError(new GatewayUnavailableError('down'))).toBe(true);
    expect(isGatewayUnavailableError(new Stripe.errors.StripeConnectionError({ message: 'conn', type: 'api_error' }))).toBe(true);
    expect(isGatewayUnavailableError(new Stripe.errors.StripeAPIError({ message: 'api', type: 'api_error' }))).toBe(true);
    expect(isGatewayUnavailableError(new Stripe.errors.StripeRateLimitError({ message: 'rate', type: 'api_error' }))).toBe(true);
    expect(isGatewayUnavailableError(new Stripe.errors.StripeAuthenticationError({ message: 'auth', type: 'invalid_request_error' }))).toBe(true);
    expect(isGatewayUnavailableError(new Stripe.errors.StripePermissionError({ message: 'perm', type: 'invalid_request_error' }))).toBe(true);
  });

  it('does not swallow 4xx request/card/idempotency Stripe errors', () => {
    expect(isGatewayUnavailableError(new Stripe.errors.StripeInvalidRequestError({ message: 'bad', type: 'invalid_request_error' }))).toBe(false);
    expect(isGatewayUnavailableError(new Stripe.errors.StripeCardError({ message: 'card', type: 'card_error' }))).toBe(false);
    expect(isGatewayUnavailableError(new Stripe.errors.StripeIdempotencyError({ message: 'idem', type: 'idempotency_error' }))).toBe(false);
  });

  it('handles network causes including AggregateError and preserves programming errors', () => {
    const fetchErr = new TypeError('fetch failed', { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) });
    const aggErr = new TypeError('fetch failed', {
      cause: new AggregateError([Object.assign(new Error('v6 refused'), { code: 'ECONNREFUSED' })], 'All promises rejected'),
    });
    expect(isGatewayUnavailableError(fetchErr)).toBe(true);
    expect(isGatewayUnavailableError(aggErr)).toBe(true);
    expect(isGatewayUnavailableError(new DOMException('timed out', 'TimeoutError'))).toBe(true);
    expect(isGatewayUnavailableError(new DOMException('aborted', 'AbortError'))).toBe(true);

    expect(isGatewayUnavailableError(new TypeError('cannot read property foo'))).toBe(false);
    expect(isGatewayUnavailableError(new RangeError('bad range'))).toBe(false);
    expect(isGatewayUnavailableError(new ReferenceError('missing var'))).toBe(false);
    expect(isGatewayUnavailableError(new Error('missing timeout config'))).toBe(false);
    expect(isGatewayUnavailableError(new Error('unexpected null pointer'))).toBe(false);
  });
});
