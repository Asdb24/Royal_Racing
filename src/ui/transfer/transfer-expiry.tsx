'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { DEFAULT_PHASE7_LIMITS } from '@/lib/phase7-settings';

const TransferExpiryHours = createContext<number>(DEFAULT_PHASE7_LIMITS.transferExpiryHours);

/** Staff can change how long an invite lasts, so pages pass the saved value down to the send form. */
export function TransferExpiryProvider({ hours, children }: { hours: number; children?: ReactNode }) {
  return <TransferExpiryHours.Provider value={hours}>{children}</TransferExpiryHours.Provider>;
}

export function useTransferExpiryHours(): number {
  return useContext(TransferExpiryHours);
}
