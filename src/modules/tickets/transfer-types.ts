import crypto from 'node:crypto';
import { env } from '@/env';

export type TicketTransferStatus =
  | 'pending'
  | 'accepted'
  | 'recalled'
  | 'declined'
  | 'expired'
  | 'returned'
  | 'cancelled_by_system';

export interface SealedTransferToken {
  iv: string;
  authTag: string;
  ciphertext: string;
}

export interface PendingTransferSummary {
  id: number;
  toEmailMasked: string;
  expiresAt: Date;
}

export interface OutgoingTransferItem {
  id: number;
  ticketId: number;
  ticketCodeMasked: string;
  toEmailMasked: string;
  status: TicketTransferStatus;
  effectiveStatus: TicketTransferStatus;
  expiresAt: Date;
  createdAt: Date;
  resolvedAt: Date | null;
  recipientDeleted: boolean;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  firstRaceAt: Date;
  venueNameEn: string;
  venueNameJa: string | null;
  venueTimezone: string;
  standCode: 'bend' | 'main' | 'finish' | 'standing';
  standKind: 'reserved' | 'general';
  seatLabel: string | null;
}

export type ViewerTransferMatch =
  | 'anonymous'
  | 'unverified'
  | 'matched'
  | 'wrong_email'
  | 'is_sender';

export interface TransferPreview {
  transferId: number;
  status: TicketTransferStatus;
  effectiveStatus: TicketTransferStatus;
  senderDisplayName: string;
  toEmailMasked: string;
  expiresAt: Date;
  viewerMatch: ViewerTransferMatch;
  eventSummary: {
    raceDaySlug: string;
    onDate: string;
    firstRaceAt: Date;
    venueNameEn: string;
    venueNameJa: string | null;
    venueTimezone: string;
    standCode: 'bend' | 'main' | 'finish' | 'standing';
    standKind: 'reserved' | 'general';
    seatLabel: string | null;
  };
}

export type TransferResult<T, E> = { ok: true; value: T } | { ok: false; error: E };

export interface CreateTransferInput {
  actorId: string;
  ticketCode: string;
  toEmail: string;
  ticketSecret?: string;
}

export type CreateTransferError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'EMAIL_NOT_VERIFIED'
  | 'INVALID_EMAIL'
  | 'SELF_TRANSFER'
  | 'NOT_FOUND'
  | 'TICKET_NOT_VALID'
  | 'TICKET_TRANSFERRED'
  | 'BUNDLE_TICKET_NOT_TRANSFERABLE'
  | 'TICKET_ON_RESALE'
  | 'TRANSFER_PENDING'
  | 'RACE_DAY_CLOSED';

export interface CreateTransferValue {
  transferId: number;
  ticketCode: string;
  toEmail: string;
  expiresAt: Date;
}

export interface AcceptTransferInput {
  actorId: string;
  token: string;
}

export type AcceptTransferError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'EMAIL_NOT_VERIFIED'
  | 'NOT_FOUND'
  | 'EMAIL_MISMATCH'
  | 'SELF_TRANSFER'
  | 'TRANSFER_EXPIRED'
  | 'TRANSFER_NOT_PENDING'
  | 'TICKET_NOT_VALID'
  | 'RACE_DAY_CLOSED'
  | 'TICKET_ON_RESALE'
  | 'RECIPIENT_LIMIT_EXCEEDED'
  | 'SENDER_NO_LONGER_OWNER';

export interface AcceptTransferValue {
  ticketCode: string;
  raceDaySlug: string;
  transferId: number;
}

export interface RecallTransferInput {
  actorId: string;
  transferId: number;
}

export type RecallTransferError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'TRANSFER_EXPIRED'
  | 'TRANSFER_NOT_PENDING';

export interface DeclineTransferInput {
  actorId: string;
  token: string;
}

export type DeclineTransferError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'EMAIL_NOT_VERIFIED'
  | 'NOT_FOUND'
  | 'SELF_TRANSFER'
  | 'EMAIL_MISMATCH'
  | 'TRANSFER_EXPIRED'
  | 'TRANSFER_NOT_PENDING';

export interface ReturnTransferredTicketInput {
  actorId: string;
  ticketCode: string;
}

export type ReturnTransferredTicketError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'NOT_TRANSFERRED_TICKET'
  | 'ORIGINAL_BUYER_DELETED'
  | 'ORIGINAL_BUYER_LIMIT_EXCEEDED'
  | 'TICKET_NOT_VALID'
  | 'RACE_DAY_CLOSED';

export interface ReturnTransferredTicketValue {
  ticketCode: string;
  raceDaySlug: string;
}

const TOKEN_FORMAT_RE = /^[A-Za-z0-9_-]{43}$/;
const EMAIL_FORMAT_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const CONTROL_CHAR_RE = /[\x00-\x1F\x7F]/;
const HKDF_INFO = 'transfer-outbox-v1';
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export function generateTransferToken(): { token: string; tokenHash: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token, 'utf8').digest('hex');
  return { token, tokenHash };
}

export function hashTransferToken(token: string): string | null {
  if (!TOKEN_FORMAT_RE.test(token)) return null;
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function normalizeTransferEmail(raw: string): string | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized.length === 0 || normalized.length > 254) return null;
  if (CONTROL_CHAR_RE.test(normalized)) return null;
  if (!EMAIL_FORMAT_RE.test(normalized)) return null;
  return normalized;
}

function deriveOutboxKey(secret?: string): Buffer {
  const raw = secret ?? env().TICKET_SECRET;
  const keyArray = crypto.hkdfSync('sha256', raw, '', HKDF_INFO, 32);
  return Buffer.from(keyArray);
}

export function sealTransferToken(token: string, secret?: string): SealedTransferToken {
  const key = deriveOutboxKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64url'),
    authTag: authTag.toString('base64url'),
    ciphertext: ciphertext.toString('base64url'),
  };
}

export function isSealedTransferToken(value: unknown): value is SealedTransferToken {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.iv === 'string' &&
    typeof rec.authTag === 'string' &&
    typeof rec.ciphertext === 'string' &&
    BASE64URL_RE.test(rec.iv) &&
    BASE64URL_RE.test(rec.authTag) &&
    BASE64URL_RE.test(rec.ciphertext)
  );
}

export function unsealTransferToken(sealed: SealedTransferToken, secret?: string): string {
  try {
    if (!isSealedTransferToken(sealed)) {
      throw new Error('bad shape');
    }
    const iv = Buffer.from(sealed.iv, 'base64url');
    const authTag = Buffer.from(sealed.authTag, 'base64url');
    const ciphertext = Buffer.from(sealed.ciphertext, 'base64url');
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      throw new Error('bad length');
    }
    const key = deriveOutboxKey(secret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    if (!TOKEN_FORMAT_RE.test(plain)) {
      throw new Error('bad token');
    }
    return plain;
  } catch {
    throw new Error('Failed to unseal transfer token');
  }
}

export function maskTicketCode(code: string): string {
  if (code.length <= 5) return code.slice(0, 1) + '•'.repeat(Math.max(0, code.length - 1));
  return `${code[0]}${'•'.repeat(code.length - 5)}${code.slice(-4)}`;
}

export function maskEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  const at = normalized.indexOf('@');
  if (at <= 0) return '***';
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  if (dot <= 0) return `${local[0]}***@***`;
  const host = domain.slice(0, dot);
  const tld = domain.slice(dot);
  return `${local[0]}***@${host[0]}***${tld}`;
}
