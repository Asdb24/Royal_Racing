import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isDemoMode } from '@/env';
import { checkDemoTransferAction } from '@/modules/demo';
import type { Viewer } from '@/modules/identity';
import {
  hashTransferToken,
  maskEmail,
  maskTicketCode,
  type OutgoingTransferItem,
  type TicketTransferStatus,
  type TransferPreview,
  type ViewerTransferMatch,
} from './transfer-types';

interface RawPreviewRow {
  id: number; status: TicketTransferStatus; from_user_id: string | null;
  from_user_name: string | null; to_email: string; expires_at: Date | string;
  order_is_demo: boolean; race_day_slug: string; on_date: string;
  first_race_at: Date | string; venue_name_en: string; venue_name_ja: string | null;
  venue_timezone: string; stand_code: 'bend' | 'main' | 'finish' | 'standing';
  stand_kind: 'reserved' | 'general'; row: string; number: number; db_now: Date | string;
}

function resolveViewerMatch(
  row: { from_user_id: string | null; to_email: string },
  viewer: Pick<Viewer, 'id' | 'email' | 'emailVerified'> | null,
): ViewerTransferMatch {
  if (!viewer) return 'anonymous';
  if (row.from_user_id !== null && row.from_user_id === viewer.id) return 'is_sender';
  if (!viewer.emailVerified) return 'unverified';
  return viewer.email.trim().toLowerCase() === row.to_email ? 'matched' : 'wrong_email';
}

function mapTransferPreview(
  r: RawPreviewRow,
  viewer: Pick<Viewer, 'id' | 'email' | 'emailVerified' | 'isDemo'> | null,
): TransferPreview {
  const expiresAt = new Date(r.expires_at);
  const now = new Date(r.db_now);
  const effectiveStatus: TicketTransferStatus =
    r.status === 'pending' && expiresAt.getTime() <= now.getTime() ? 'expired' : r.status;
  return {
    transferId: Number(r.id),
    status: r.status,
    effectiveStatus,
    senderDisplayName: r.from_user_name ?? '',
    toEmailMasked: maskEmail(r.to_email),
    expiresAt,
    viewerMatch: resolveViewerMatch(r, viewer),
    eventSummary: {
      raceDaySlug: r.race_day_slug,
      onDate: r.on_date,
      firstRaceAt: new Date(r.first_race_at),
      venueNameEn: r.venue_name_en,
      venueNameJa: r.venue_name_ja,
      venueTimezone: r.venue_timezone,
      standCode: r.stand_code,
      standKind: r.stand_kind,
      seatLabel: r.stand_kind === 'reserved' ? `${r.row}${Number(r.number)}` : null,
    },
  };
}

export async function previewTransferByToken(
  db: Db,
  token: string,
  viewer: Pick<Viewer, 'id' | 'email' | 'emailVerified' | 'isDemo'> | null,
): Promise<TransferPreview | null> {
  const tokenHash = hashTransferToken(token);
  if (!tokenHash) return null;
  const rows = await queryRows<RawPreviewRow>(
    db,
    sql`
      SELECT
        tt.id, tt.status, tt.from_user_id, sender.name AS from_user_name,
        tt.to_email, tt.expires_at, o.is_demo AS order_is_demo,
        rd.slug AS race_day_slug, rd.on_date, rd.first_race_at,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.timezone AS venue_timezone,
        st.code AS stand_code, st.kind AS stand_kind, s.row, s.number,
        clock_timestamp() AS db_now
      FROM ticket_transfers tt
      JOIN tickets t ON t.id = tt.ticket_id
      JOIN orders o ON o.id = t.order_id
      JOIN order_items oi ON oi.id = t.order_item_id
      JOIN stands st ON st.id = oi.stand_id
      JOIN seats s ON s.id = t.seat_id
      JOIN race_days rd ON rd.id = t.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      LEFT JOIN users sender ON sender.id = tt.from_user_id
      WHERE tt.token_hash = ${tokenHash}
    `,
  );
  const r = rows[0];
  if (!r) return null;
  if (r.order_is_demo && !isDemoMode()) return null;
  if (viewer && checkDemoTransferAction(viewer, 'previewTransferByToken', { targetIsDemo: Boolean(r.order_is_demo) }) !== 'ALLOW') {
    return null;
  }
  return mapTransferPreview(r, viewer);
}

export async function listOutgoingTransfers(db: Db, userId: string): Promise<OutgoingTransferItem[]> {
  const rows = await queryRows<{
    id: number; ticket_id: number; ticket_code: string; ticket_holder_id: string | null;
    to_email: string; to_user_id: string | null; status: TicketTransferStatus;
    expires_at: Date | string; created_at: Date | string; resolved_at: Date | string | null;
    race_day_id: number; race_day_slug: string; on_date: string; first_race_at: Date | string;
    venue_name_en: string; venue_name_ja: string | null; venue_timezone: string;
    stand_code: 'bend' | 'main' | 'finish' | 'standing'; stand_kind: 'reserved' | 'general';
    row: string; number: number; db_now: Date | string;
  }>(
    db,
    sql`
      SELECT
        tt.id, tt.ticket_id, t.code AS ticket_code, t.holder_id AS ticket_holder_id,
        tt.to_email, tt.to_user_id, tt.status, tt.expires_at, tt.created_at, tt.resolved_at,
        rd.id AS race_day_id, rd.slug AS race_day_slug, rd.on_date, rd.first_race_at,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja, v.timezone AS venue_timezone,
        st.code AS stand_code, st.kind AS stand_kind, s.row, s.number,
        clock_timestamp() AS db_now
      FROM ticket_transfers tt
      JOIN tickets t ON t.id = tt.ticket_id
      JOIN order_items oi ON oi.id = t.order_item_id
      JOIN stands st ON st.id = oi.stand_id
      JOIN seats s ON s.id = t.seat_id
      JOIN race_days rd ON rd.id = t.race_day_id
      JOIN venues v ON v.id = rd.venue_id
      WHERE tt.from_user_id = ${userId}
        AND tt.status IN ('pending', 'accepted', 'returned', 'cancelled_by_system')
      ORDER BY tt.created_at DESC, tt.id DESC
    `,
  );
  return rows.map((r) => {
    const expiresAt = new Date(r.expires_at);
    const now = new Date(r.db_now);
    const effectiveStatus: TicketTransferStatus =
      r.status === 'pending' && expiresAt.getTime() <= now.getTime() ? 'expired' : r.status;
    return {
      id: Number(r.id),
      ticketId: Number(r.ticket_id),
      ticketCodeMasked: maskTicketCode(r.ticket_code),
      toEmailMasked: maskEmail(r.to_email),
      status: r.status,
      effectiveStatus,
      expiresAt,
      createdAt: new Date(r.created_at),
      resolvedAt: r.resolved_at ? new Date(r.resolved_at) : null,
      recipientDeleted: r.status === 'cancelled_by_system' && r.to_user_id === null && r.ticket_holder_id === null,
      raceDayId: Number(r.race_day_id),
      raceDaySlug: r.race_day_slug,
      onDate: r.on_date,
      firstRaceAt: new Date(r.first_race_at),
      venueNameEn: r.venue_name_en,
      venueNameJa: r.venue_name_ja,
      venueTimezone: r.venue_timezone,
      standCode: r.stand_code,
      standKind: r.stand_kind,
      seatLabel: r.stand_kind === 'reserved' ? `${r.row}${Number(r.number)}` : null,
    };
  });
}
