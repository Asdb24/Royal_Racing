import Stripe from 'stripe';

const NETWORK_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_ABORTED',
]);

const NETWORK_MESSAGE_PATTERN =
  /\b(?:ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_[A-Z_]+|socket hang up|connection timeout|request timed out|socket timed out|timed out|network error|service unavailable|bad gateway|gateway timeout|rate limit exceeded)\b/i;

export class GatewayUnavailableError extends Error {
  readonly orphanGatewayRef?: string;

  constructor(message: string, options?: { cause?: unknown; orphanGatewayRef?: string }) {
    super(message, options);
    this.name = 'GatewayUnavailableError';
    this.orphanGatewayRef = options?.orphanGatewayRef;
  }
}

function hasNetworkCode(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const code = (value as { code?: unknown }).code;
  if (typeof code === 'string' && NETWORK_ERROR_CODES.has(code)) return true;
  const nested = (value as { errors?: unknown }).errors;
  return Array.isArray(nested) && nested.some(hasNetworkCode);
}

function isUnavailableStripeError(err: Stripe.errors.StripeError): boolean {
  if (
    err instanceof Stripe.errors.StripeConnectionError ||
    err instanceof Stripe.errors.StripeAPIError ||
    err instanceof Stripe.errors.StripeRateLimitError ||
    err instanceof Stripe.errors.StripeAuthenticationError ||
    err instanceof Stripe.errors.StripePermissionError
  ) {
    return true;
  }
  return typeof err.statusCode === 'number' && (err.statusCode >= 500 || err.statusCode === 429);
}

function isProgrammingError(err: Error): boolean {
  return (
    err instanceof ReferenceError ||
    err instanceof SyntaxError ||
    err instanceof RangeError ||
    err instanceof URIError ||
    err instanceof EvalError
  );
}

export function isGatewayUnavailableError(err: unknown): boolean {
  if (err instanceof GatewayUnavailableError) return true;
  if (err instanceof Stripe.errors.StripeError) return isUnavailableStripeError(err);
  if (!(err instanceof Error)) return false;
  if (isProgrammingError(err)) return false;
  if (err instanceof TypeError) {
    return hasNetworkCode((err as { cause?: unknown }).cause);
  }
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  if (hasNetworkCode(err) || hasNetworkCode((err as { cause?: unknown }).cause)) return true;
  const statusCode = (err as { statusCode?: unknown }).statusCode;
  if (typeof statusCode === 'number' && (statusCode >= 500 || statusCode === 429)) return true;
  return NETWORK_MESSAGE_PATTERN.test(err.message);
}
