import { hasLocale } from 'next-intl';
import { z } from 'zod';
import { routing, type Locale } from '@/i18n/routing';

export const MAX_NAME_LENGTH = 200;
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

export interface FormFieldError {
  fieldId?: string;
  message: string;
}

export interface AccountActionState {
  attemptId: number;
  status: 'idle' | 'error' | 'success';
  message?: string;
  errors: FormFieldError[];
  fieldErrors: Record<string, string>;
  values?: Record<string, string>;
  unverifiedEmail?: string;
}

export const INITIAL_ACTION_STATE: AccountActionState = {
  attemptId: 0,
  status: 'idle',
  errors: [],
  fieldErrors: {},
};

const emailSchema = z.email().max(254);

export function readFormString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

export function readLocale(formData: FormData): Locale {
  const raw = readFormString(formData, 'locale');
  return hasLocale(routing.locales, raw) ? raw : routing.defaultLocale;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return emailSchema.safeParse(email).success;
}

export function makeErrorState(
  prev: AccountActionState,
  errors: FormFieldError[],
  values?: Record<string, string>,
  unverifiedEmail?: string,
): AccountActionState {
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
    values,
    unverifiedEmail,
  };
}

export function makeSuccessState(
  prev: AccountActionState,
  message: string,
  values?: Record<string, string>,
): AccountActionState {
  return {
    attemptId: prev.attemptId + 1,
    status: 'success',
    message,
    errors: [],
    fieldErrors: {},
    values,
  };
}
