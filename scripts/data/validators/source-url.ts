import type { ValidationContext } from './csv-reader.ts';
import { addError } from './csv-reader.ts';

export const URL_RE = /^https?:\/\/[^\s]+$/;

export const BLOCKED_DOMAIN_RE =
  /(?:^|\/\/|\.)(?:toba\.org|bloodhorse\.com|equibase\.com|paulickreport\.com|twinspires\.com|ftboa\.com|brisnet\.com|theracingbiz\.com|nyra\.com)(?:\/|$)/i;

export interface SourceUrlOptions {
  rejectBlockedDomain?: boolean;
}

export function isHomepageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const hasEmptyPath = parsed.pathname === '' || parsed.pathname === '/';
    return hasEmptyPath && parsed.search === '';
  } catch {
    return false;
  }
}

export function validateSourceUrl(
  ctx: ValidationContext,
  file: string,
  line: number,
  rawUrl: string,
  options: SourceUrlOptions = {},
): void {
  if (!URL_RE.test(rawUrl)) {
    addError(ctx, file, line, `Invalid source_url "${rawUrl}".`);
    return;
  }
  try {
    new URL(rawUrl);
  } catch {
    addError(ctx, file, line, `Unparseable source_url "${rawUrl}".`);
    return;
  }
  if (isHomepageUrl(rawUrl)) {
    addError(ctx, file, line, `source_url must not be a bare homepage "${rawUrl}".`);
  }
  if (options.rejectBlockedDomain && BLOCKED_DOMAIN_RE.test(rawUrl)) {
    addError(ctx, file, line, `Blocked domain in source_url "${rawUrl}".`);
  }
}
