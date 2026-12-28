export interface SimulatorActionState {
  status: 'idle' | 'error';
  message: string | null;
}

export const INITIAL_SIMULATOR_STATE: SimulatorActionState = {
  status: 'idle',
  message: null,
};
