import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { getPgErrorCode } from '@/db/error';
import { enqueue } from '@/modules/outbox';
import { generateTicketCode } from './issue';
import { maskEmail, type PendingTransferSummary } from './transfer-types';

const MAX_CODE_ROTATE_ATTEMPTS = 5;

export async function readDbClock(tdb: Db): Promise<Date> {
  const [row] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  return new Date(row!.now);
}

export async function lockUsersForTransfer(
  tdb: Db,
  ids: readonly string[],
  mode: 'FOR UPDATE' | 'FOR SHARE',
): Promise<Map<string, { id: string; name: string; email: string; emailVerified: boolean; locale: 'en' | 'ja' | 'vi'; isDemo: boolean }>> {
  const uniqueSorted = [...new Set(ids)].sort();
  if (uniqueSorted.length === 0) return new Map();
  const idList = sql.join(uniqueSorted.map((id) => sql`${id}::text`), sql`, `);
  const rows = await queryRows<{
    id: string; name: string; email: string; email_verified: boolean;
    locale: 'en' | 'ja' | 'vi'; is_demo: boolean;
  }>(
    tdb,
    sql`
      SELECT id, name, email, email_verified, locale, is_demo
      FROM users
      WHERE id IN (${idList})
      ORDER BY id ASC
      ${sql.raw(mode)}
    `,
  );
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        name: r.name,
        email: r.email,
        emailVerified: Boolean(r.email_verified),
        locale: r.locale,
        isDemo: Boolean(r.is_demo),
      },
    ]),
  );
}

export async function rotateTicketCodeTx(
  tdb: Db,
  ticketId: number,
  oldCode: string,
  nextHolderId: string,
  generate: () => string = generateTicketCode,
): Promise<{ code: string; qrVersion: number }> {
  for (let attempt = 0; attempt < MAX_CODE_ROTATE_ATTEMPTS; attempt++) {
    const newCode = generate();
    if (newCode === oldCode) continue;
    try {
      const rows = await tdb.transaction(async (sp) =>
        queryRows<{ code: string; qr_version: number }>(
          sp as unknown as Db,
          sql`
            UPDATE tickets
            SET code = ${newCode}, holder_id = ${nextHolderId}, qr_version = qr_version + 1
            WHERE id = ${ticketId}
            RETURNING code, qr_version
          `,
        ),
      );
      if (rows[0]) {
        return { code: rows[0].code, qrVersion: Number(rows[0].qr_version) };
      }
    } catch (err) {
      if (getPgErrorCode(err) === '23505') continue;
      throw err;
    }
  }
  throw new Error('Failed to rotate ticket code');
}

export async function stripTransferInviteSealedToken(tdb: Db, transferId: number): Promise<void> {
  await tdb.execute(sql`
    UPDATE outbox
    SET payload = payload - 'sealedToken'
    WHERE kind = 'transfer_invite_mail'::outbox_kind
      AND (payload->>'transferId') = ${String(transferId)}
  `);
}

export async function markTransferExpiredTx(
  tdb: Db,
  params: {
    transferId: number;
    ticketId: number;
    orderId: number;
    fromUserId: string | null;
    now: Date;
  },
): Promise<void> {
  await tdb.execute(sql`
    UPDATE ticket_transfers
    SET status = 'expired'::ticket_transfer_status, resolved_at = ${params.now}
    WHERE id = ${params.transferId}
  `);
  await stripTransferInviteSealedToken(tdb, params.transferId);
  if (params.fromUserId) {
    await enqueue(tdb, {
      kind: 'transfer_cancelled_mail',
      payload: {
        reason: 'expired',
        transferId: params.transferId,
        ticketId: params.ticketId,
        orderId: params.orderId,
        recipient: 'sender',
      },
      dedupeKey: `transfer_cancelled_mail:expired:${params.transferId}`,
    });
  }
}

export async function readOrderPackageId(tdb: Db, orderId: number): Promise<number | null> {
  const [row] = await queryRows<{ package_id: number | null }>(
    tdb,
    sql`SELECT package_id FROM orders WHERE id = ${orderId}`,
  );
  return row?.package_id === null || row?.package_id === undefined ? null : Number(row.package_id);
}

export async function hasActiveResaleListingTx(tdb: Db, ticketId: number): Promise<boolean> {
  const [tbl] = await queryRows<{ reg: string | null }>(
    tdb,
    sql`SELECT to_regclass('public.resale_listings')::text AS reg`,
  );
  if (!tbl?.reg) return false;
  const rows = await queryRows<{ id: number }>(
    tdb,
    sql`
      SELECT id FROM resale_listings
      WHERE ticket_id = ${ticketId} AND status IN ('listed', 'held')
      ORDER BY id
      FOR SHARE
    `,
  );
  return rows.length > 0;
}

export async function loadPendingTransferMap(
  db: Db,
  ticketIds: readonly number[],
  now: Date,
): Promise<Map<number, PendingTransferSummary>> {
  const uniqueIds = [...new Set(ticketIds)];
  if (uniqueIds.length === 0) return new Map();
  const idList = sql.join(uniqueIds.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{
    id: number; ticket_id: number; to_email: string; expires_at: Date | string;
  }>(
    db,
    sql`
      SELECT id, ticket_id, to_email, expires_at
      FROM ticket_transfers
      WHERE ticket_id IN (${idList})
        AND status = 'pending'
        AND expires_at > ${now.toISOString()}::timestamptz
    `,
  );
  return new Map(
    rows.map((r) => [
      Number(r.ticket_id),
      {
        id: Number(r.id),
        toEmailMasked: maskEmail(r.to_email),
        expiresAt: new Date(r.expires_at),
      },
    ]),
  );
}
