export interface StandaloneProofVerification {
  valid: boolean;
  reason?: string;
}

export function verifyBallotProofStandalone(proof: unknown): StandaloneProofVerification;
