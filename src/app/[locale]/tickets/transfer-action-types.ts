import type { FormErrorItem } from '@/ui/form-error';

export type TransferResultKind = 'sent' | 'recalled' | 'accepted' | 'declined' | 'returned';

export interface TransferFormState {
  status: 'idle' | 'error' | 'success';
  attemptId: number;
  message: string | null;
  errorCode: string | null;
  errors: FormErrorItem[];
  fieldErrors: Record<string, string>;
  values: Record<string, string>;
  resultKind?: TransferResultKind;
}

export const INITIAL_TRANSFER_FORM_STATE: TransferFormState = {
  status: 'idle',
  attemptId: 0,
  message: null,
  errorCode: null,
  errors: [],
  fieldErrors: {},
  values: {},
};

export function transferEmailInputId(ticketCode: string): string {
  return `transfer-recipient-email-${ticketCode}`;
}
