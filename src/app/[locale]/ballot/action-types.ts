import type { FormErrorItem } from '@/ui/form-error';

export interface BallotActionState {
  attemptId: number;
  status: 'idle' | 'error' | 'success';
  message?: string;
  errors: FormErrorItem[];
  fieldErrors: Record<string, string>;
  values?: Record<string, string>;
}

export const INITIAL_BALLOT_ACTION_STATE: BallotActionState = {
  attemptId: 0,
  status: 'idle',
  errors: [],
  fieldErrors: {},
};
