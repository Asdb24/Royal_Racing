import { hasLocale } from 'next-intl';
import { routing, type Locale } from '@/i18n/routing';
import type { AdminOrderRefundPreview, CancelRaceDaySnapshot } from '@/modules/admin';

export interface AdminFieldError {
  fieldId?: string;
  fieldLabel?: string;
  message: string;
}

export interface StaleValueItem {
  label: string;
  value: string;
}

export interface AdminActionState {
  attemptId: number;
  status: 'idle' | 'error' | 'warning' | 'success';
  message?: string;
  errors: AdminFieldError[];
  fieldErrors: Record<string, string>;
  values?: Record<string, string>;
  version?: number;
  stale?: boolean;
  latestValues?: StaleValueItem[];
  createdSlug?: string;
  refundPreview?: AdminOrderRefundPreview;
  cancelPreview?: CancelRaceDaySnapshot;
}

export const INITIAL_ADMIN_ACTION_STATE: AdminActionState = {
  attemptId: 0,
  status: 'idle',
  errors: [],
  fieldErrors: {},
};

export function readAdminFormString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

export function readAdminLocale(formData: FormData): Locale {
  const raw = readAdminFormString(formData, 'locale');
  return hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
}

export function makeAdminError(
  prev: AdminActionState,
  errors: AdminFieldError[],
  opts?: {
    values?: Record<string, string>;
    stale?: boolean;
    latestValues?: StaleValueItem[];
    refundPreview?: AdminOrderRefundPreview;
    cancelPreview?: CancelRaceDaySnapshot;
  },
): AdminActionState {
  const fieldErrors: Record<string, string> = {};
  for (const err of errors) {
    if (err.fieldId && !fieldErrors[err.fieldId]) {
      fieldErrors[err.fieldId] = err.message;
    }
  }
  return {
    attemptId: prev.attemptId + 1,
    status: 'error',
    errors,
    fieldErrors,
    values: opts?.values,
    stale: opts?.stale,
    latestValues: opts?.latestValues,
    refundPreview: opts?.refundPreview,
    cancelPreview: opts?.cancelPreview,
    version: prev.version,
  };
}

export function makeAdminWarning(
  prev: AdminActionState,
  message: string,
  opts?: { values?: Record<string, string>; version?: number },
): AdminActionState {
  return {
    attemptId: prev.attemptId + 1,
    status: 'warning',
    message,
    errors: [],
    fieldErrors: {},
    values: opts?.values,
    version: opts?.version ?? prev.version,
  };
}

export function makeAdminSuccess(
  prev: AdminActionState,
  message: string,
  opts?: { values?: Record<string, string>; version?: number; createdSlug?: string },
): AdminActionState {
  return {
    attemptId: prev.attemptId + 1,
    status: 'success',
    message,
    errors: [],
    fieldErrors: {},
    values: opts?.values,
    version: opts?.version ?? prev.version,
    createdSlug: opts?.createdSlug,
  };
}
