import type { Db } from '@/db/client';
import type { HeldOrder, HoldError, Locale, Result, StandCode } from '@/modules/booking';

export type LotteryStatus = 'scheduled' | 'open' | 'claim_window' | 'completed' | 'cancelled';

export type LotteryEntryStatus =
  | 'submitted'
  | 'withdrawn'
  | 'won'
  | 'lost'
  | 'claimed'
  | 'expired'
  | 'cancelled';

export type CreateLotteryError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'INVALID_STATUS'
  | 'NO_PRICES'
  | 'HAS_EXISTING_ORDERS'
  | 'IN_ACTIVE_PACKAGE'
  | 'LOTTERY_ALREADY_EXISTS'
  | 'INVALID_WINDOW';

export interface CreateLotteryInput {
  raceDayId: number;
  registrationOpensAt: Date;
  registrationClosesAt: Date;
  claimWindowHours?: number;
}

export interface CreateLotteryOptions {
  masterSecret?: string;
  hasActivePackage?: (tx: Db, raceDayId: number) => Promise<boolean>;
}

export interface CreateLotteryResult {
  lotteryId: number;
  status: 'scheduled' | 'open';
  seedCommitment: string;
}

export type DrawLotteryError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'DEMO_READ_ONLY'
  | 'NOT_FOUND'
  | 'ALREADY_DRAWN'
  | 'CANCELLED'
  | 'REGISTRATION_STILL_OPEN'
  | 'SEED_DECRYPT_FAILED';

export interface DrawLotteryOptions {
  masterSecrets?: readonly string[];
  systemActor?: 'system:jobs';
  onGeneralSaleOpened?: OnGeneralSaleOpenedHook;
}

export interface DrawLotteryResult {
  lotteryId: number;
  status: 'claim_window' | 'completed';
  entriesCount: number;
  winnersCount: number;
  losersCount: number;
  expiredImmediatelyCount: number;
  claimEndsAt: Date | null;
  entriesDigest: string;
}

export type SubmitBallotError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'EMAIL_NOT_VERIFIED'
  | 'NOT_FOUND'
  | 'NOT_OPEN'
  | 'ALREADY_ENTERED'
  | 'INVALID_STAND'
  | 'INVALID_QUANTITY'
  | 'TOO_MANY_REQUESTS';

export interface SubmitBallotEntryInput {
  userId: string;
  lotteryId: number;
  standId: number;
  quantity: number;
}

export interface SubmitBallotEntryResult {
  entryId: number;
  standId: number;
  quantity: number;
  createdAt: Date;
}

export type WithdrawBallotError = 'NOT_FOUND' | 'REGISTRATION_CLOSED' | 'INVALID_STATUS';

export interface WithdrawBallotEntryInput {
  userId: string;
  entryId: number;
}

export type BallotHoldError =
  | HoldError
  | {
      code:
        | 'BALLOT_ENTRY_INVALID'
        | 'BALLOT_WINDOW_EXPIRED'
        | 'BALLOT_WRONG_STAND'
        | 'BALLOT_QUANTITY_EXCEEDED'
        | 'BALLOT_ALREADY_CLAIMED';
    };

export interface HoldBallotSeatsInput {
  userId: string;
  entryId: number;
  seatIds: readonly number[];
  locale: Locale;
}

export interface HoldBallotGeneralInput {
  userId: string;
  entryId: number;
  standId: number;
  count: number;
  locale: Locale;
}

export interface BallotDrawEntryInput {
  id: number;
  standId: number;
  quantity: number;
  createdAtMs: number;
}

export interface BallotDrawEntryOutput {
  id: number;
  standId: number;
  quantity: number;
  drawRank: string;
  result: 'won' | 'lost';
}

export interface BallotDrawOutput {
  entriesDigest: string;
  finalSeed: string;
  results: BallotDrawEntryOutput[];
}

export type BallotProofFailureReason =
  | 'INVALID_FORMAT'
  | 'COMMITMENT_MISMATCH'
  | 'DIGEST_MISMATCH'
  | 'RANK_MISMATCH'
  | 'RESULT_MISMATCH'
  | 'DUPLICATE_ENTRY_ID'
  | 'UNKNOWN_STAND';

export type BallotProofVerification =
  | { valid: true }
  | { valid: false; reason: BallotProofFailureReason };

export interface BallotProofStand {
  standId: number;
  standCode: StandCode;
  standCapacity: number;
}

export interface BallotProofEntry {
  entryId: number;
  standId: number;
  standCode: StandCode;
  quantity: number;
  createdAtMs: number;
  drawRank: string;
  result: 'won' | 'lost';
}

export interface BallotProof {
  lotteryId: number;
  raceDayId: number;
  raceDaySlug: string;
  status: 'claim_window' | 'completed' | 'cancelled';
  seedCommitment: string;
  seedRevealed: string;
  entriesDigest: string;
  drawnAt: string;
  claimEndsAt: string | null;
  stands: BallotProofStand[];
  entries: BallotProofEntry[];
}

export interface UserBallotEntrySummary {
  entryId: number;
  lotteryId: number;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  venueNameEn: string;
  venueNameJa: string | null;
  standId: number;
  standCode: StandCode;
  quantity: number;
  status: LotteryEntryStatus;
  lotteryStatus: LotteryStatus;
  registrationClosesAt: Date;
  claimExpiresAt: Date | null;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface PublicLotterySummary {
  id: number;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  firstRaceAt: Date;
  venueNameEn: string;
  venueNameJa: string | null;
  status: LotteryStatus;
  registrationOpensAt: Date;
  registrationClosesAt: Date;
  claimWindowHours: number;
  claimEndsAt: Date | null;
  seedCommitment: string;
  hasProof: boolean;
  isDemo: boolean;
  viewerEntry: {
    id: number;
    standId: number;
    standCode: StandCode;
    quantity: number;
    status: LotteryEntryStatus;
    claimExpiresAt: Date | null;
  } | null;
}

export interface AdminLotteryStandStat {
  standId: number;
  standCode: StandCode;
  capacity: number;
  entryCount: number;
  requestedTickets: number;
  winnerCount: number;
  winningTickets: number;
}

export interface AdminLotteryDetail {
  id: number;
  raceDayId: number;
  status: LotteryStatus;
  registrationOpensAt: Date;
  registrationClosesAt: Date;
  claimWindowHours: number;
  claimEndsAt: Date | null;
  seedCommitment: string;
  seedRevealed: string | null;
  entriesDigest: string | null;
  drawnAt: Date | null;
  isDemo: boolean;
  totalEntries: number;
  totalRequestedTickets: number;
  stands: AdminLotteryStandStat[];
}

export type OnGeneralSaleOpenedHook = (
  tdb: Db,
  input: { raceDayId: number; version: number; dedupeSuffix: string; actorIsDemo?: boolean },
) => Promise<void>;

export type BallotHoldResult = Result<HeldOrder, BallotHoldError>;
