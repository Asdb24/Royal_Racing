import type { TransferInvitePageData } from '@/app/[locale]/tickets/transfer/[token]/transfer-page-data';

export type InviteViewKind =
  | 'not_found'
  | 'race_day_cancelled'
  | 'race_day_closed'
  | 'expired'
  | 'recalled'
  | 'declined'
  | 'accepted'
  | 'returned'
  | 'cancelled_by_system'
  | 'signed_out'
  | 'unverified'
  | 'wrong_account'
  | 'is_sender'
  | 'daily_limit'
  | 'ready';

export function resolveInviteViewKind(data: TransferInvitePageData): InviteViewKind {
  const { preview, raceDayStatus, nowIso, atDailyLimit } = data;
  if (!preview) return 'not_found';
  if (raceDayStatus === 'cancelled') return 'race_day_cancelled';
  if (preview.effectiveStatus === 'expired') return 'expired';
  if (preview.effectiveStatus === 'recalled') return 'recalled';
  if (preview.effectiveStatus === 'declined') return 'declined';
  if (preview.effectiveStatus === 'accepted') return 'accepted';
  if (preview.effectiveStatus === 'returned') return 'returned';
  if (preview.effectiveStatus === 'cancelled_by_system') return 'cancelled_by_system';

  const nowMs = Date.parse(nowIso);
  if (
    raceDayStatus === 'finished' ||
    preview.eventSummary.firstRaceAt.getTime() <= nowMs
  ) {
    return 'race_day_closed';
  }
  if (preview.viewerMatch === 'anonymous') return 'signed_out';
  if (preview.viewerMatch === 'is_sender') return 'is_sender';
  if (preview.viewerMatch === 'unverified') return 'unverified';
  if (preview.viewerMatch === 'wrong_email') return 'wrong_account';
  if (atDailyLimit) return 'daily_limit';
  return 'ready';
}
