import crypto from 'node:crypto';
import { sanitizeValue } from './log-redaction';
import { scrubString } from './log-scrub';

export type LogLevel = 'info' | 'warn' | 'error';
export type LogWriter = (line: string) => void;

const REQUEST_ID_RE = /^[a-zA-Z0-9._-]{8,64}$/;

export { sanitizeUrlForLog } from './log-redaction';

export function getRequestId(headers?: Headers | null): string {
  const incoming = headers?.get('x-request-id')?.trim();
  if (incoming && REQUEST_ID_RE.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}

function defaultWriter(level: LogLevel): LogWriter {
  return (line) => {
    const stream = level === 'error' ? process.stderr : process.stdout;
    stream.write(line);
  };
}

export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
  opts: { requestId?: string; writer?: LogWriter } = {},
): void {
  const safeFields = sanitizeValue(fields, 0, new WeakSet<object>()) as Record<string, unknown>;
  const record: Record<string, unknown> = {
    ...safeFields,
    time: new Date().toISOString(),
    level,
    requestId: opts.requestId ?? 'system',
    event: scrubString(event),
  };
  const write = opts.writer ?? defaultWriter(level);
  write(`${JSON.stringify(record)}\n`);
}

export interface RequestLogger {
  requestId: string;
  info: (event: string, fields?: Record<string, unknown>) => void;
  warn: (event: string, fields?: Record<string, unknown>) => void;
  error: (event: string, fields?: Record<string, unknown>) => void;
}

export function createRequestLogger(requestId: string, writer?: LogWriter): RequestLogger {
  return {
    requestId,
    info: (event, fields) => logEvent('info', event, fields, { requestId, writer }),
    warn: (event, fields) => logEvent('warn', event, fields, { requestId, writer }),
    error: (event, fields) => logEvent('error', event, fields, { requestId, writer }),
  };
}
