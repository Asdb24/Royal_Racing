export interface SimulatorActionState {
  status: 'idle' | 'error' | 'closed';
  message: string | null;
  paymentStatus?: 'succeeded' | 'declined' | 'expired';
}

export const INITIAL_SIMULATOR_STATE: SimulatorActionState = {
  status: 'idle',
  message: null,
};
