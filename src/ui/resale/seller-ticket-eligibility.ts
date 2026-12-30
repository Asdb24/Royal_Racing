export type ResaleIneligibleKey =
  | 'emailNotVerified'
  | 'received'
  | 'bundle'
  | 'alreadyListed'
  | 'pendingTransfer'
  | 'notValid'
  | 'salesClosed'
  | 'lastTicketWithAddOns';

export interface ResaleEligibilityInput {
  isOriginalBuyer: boolean;
  isCancelled: boolean;
  status: 'valid' | 'used' | 'cancelled';
  packageId: number | null;
  hasPendingTransfer: boolean;
  activeResaleStatus?: 'listed' | 'held' | null;
  blocksLastTicketWithAddOns?: boolean;
  raceDayStatus: string;
  salesCloseAt?: Date;
  firstRaceAt: Date;
  nowMs?: number;
  viewerEmailVerified: boolean;
}

export function getResaleBlockReason(input: ResaleEligibilityInput): ResaleIneligibleKey | null {
  if (!input.isOriginalBuyer) return 'received';
  if (input.packageId !== null) return 'bundle';
  if (input.activeResaleStatus === 'listed' || input.activeResaleStatus === 'held') {
    return 'alreadyListed';
  }
  if (input.hasPendingTransfer) return 'pendingTransfer';
  if (input.isCancelled || input.status !== 'valid') return 'notValid';
  const closedByTime =
    input.nowMs !== undefined &&
    input.salesCloseAt !== undefined &&
    input.salesCloseAt.getTime() <= input.nowMs;
  if (input.raceDayStatus !== 'on_sale' || closedByTime) return 'salesClosed';
  if (input.blocksLastTicketWithAddOns) return 'lastTicketWithAddOns';
  if (!input.viewerEmailVerified) return 'emailNotVerified';
  return null;
}

/** Shows a one-sentence reason on My tickets only where a user would expect to see a sell button. */
export function getTicketCardResaleNoteKey(input: ResaleEligibilityInput): ResaleIneligibleKey | null {
  if (input.isCancelled || input.status !== 'valid') return null;
  if (input.activeResaleStatus === 'listed' || input.activeResaleStatus === 'held') return null;
  if (input.raceDayStatus === 'finished' || input.raceDayStatus === 'cancelled') return null;
  if (input.nowMs !== undefined && input.firstRaceAt.getTime() <= input.nowMs) return null;
  return getResaleBlockReason(input);
}
