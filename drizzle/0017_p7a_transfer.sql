CREATE TABLE "ticket_transfers" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ticket_transfers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"ticket_id" integer NOT NULL,
	"from_user_id" text,
	"to_email" text NOT NULL,
	"to_user_id" text,
	"token_hash" text NOT NULL,
	"status" "ticket_transfer_status" DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "ticket_transfers_tokenHash_unique" UNIQUE("token_hash"),
	CONSTRAINT "ticket_transfers_resolved_consistency" CHECK (("ticket_transfers"."status" = 'pending' AND "ticket_transfers"."resolved_at" IS NULL) OR ("ticket_transfers"."status" <> 'pending' AND "ticket_transfers"."resolved_at" IS NOT NULL)),
	CONSTRAINT "ticket_transfers_to_user_required" CHECK ("ticket_transfers"."status" <> 'accepted' OR "ticket_transfers"."to_user_id" IS NOT NULL),
	CONSTRAINT "ticket_transfers_to_email_normalized" CHECK ("ticket_transfers"."to_email" = lower(btrim("ticket_transfers"."to_email")) AND "ticket_transfers"."to_email" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
	CONSTRAINT "ticket_transfers_expires_after_created" CHECK ("ticket_transfers"."expires_at" > "ticket_transfers"."created_at"),
	CONSTRAINT "ticket_transfers_token_hash_format" CHECK ("ticket_transfers"."token_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "ticket_transfers_no_self_transfer" CHECK ("ticket_transfers"."from_user_id" IS NULL OR "ticket_transfers"."to_user_id" IS NULL OR "ticket_transfers"."from_user_id" <> "ticket_transfers"."to_user_id")
);
--> statement-breakpoint
ALTER TABLE "ticket_transfers" ADD CONSTRAINT "ticket_transfers_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_transfers" ADD CONSTRAINT "ticket_transfers_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_transfers" ADD CONSTRAINT "ticket_transfers_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_transfers_ticket_pending_unique" ON "ticket_transfers" USING btree ("ticket_id") WHERE "ticket_transfers"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "ticket_transfers_from_user_created_idx" ON "ticket_transfers" USING btree ("from_user_id","created_at");--> statement-breakpoint
CREATE INDEX "ticket_transfers_to_email_status_idx" ON "ticket_transfers" USING btree ("to_email","status");--> statement-breakpoint
CREATE INDEX "ticket_transfers_status_expires_idx" ON "ticket_transfers" USING btree ("status","expires_at") WHERE "ticket_transfers"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "ticket_transfers_ticket_status_idx" ON "ticket_transfers" USING btree ("ticket_id","status");--> statement-breakpoint
INSERT INTO "settings" ("key", "value") VALUES
	('transfer_expiry_hours', '48'::jsonb)
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- P7A delete-user trigger: extends 0016_phase7_base (steps >= 6 only; preserves waitlist_held,
-- EPQ re-read of pending orders, and expire_payment loop; never touches 'returned' rows).
CREATE OR REPLACE FUNCTION "public"."release_user_holds_before_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_pending_order_ids integer[] := ARRAY[]::integer[];
  v_all_order_ids integer[] := ARRAY[]::integer[];
  v_seat_ids integer[] := ARRAY[]::integer[];
  v_ticket_ids integer[] := ARRAY[]::integer[];
  v_cancelled_transfer_ids integer[] := ARRAY[]::integer[];
  v_order record;
  v_payment record;
  v_now timestamptz;
BEGIN
  SELECT COALESCE(ARRAY_AGG(id ORDER BY id), ARRAY[]::integer[])
  INTO v_pending_order_ids
  FROM "public"."orders"
  WHERE user_id = OLD.id AND status = 'pending';

  SELECT COALESCE(ARRAY_AGG(DISTINCT oid ORDER BY oid) FILTER (WHERE oid IS NOT NULL), ARRAY[]::integer[])
  INTO v_all_order_ids
  FROM (
    SELECT id AS oid
    FROM "public"."orders"
    WHERE user_id = OLD.id AND status = 'pending'
    UNION
    SELECT t.order_id AS oid
    FROM "public"."tickets" t
    WHERE t.holder_id = OLD.id
       OR t.id IN (
         SELECT ticket_id FROM "public"."ticket_transfers"
         WHERE (from_user_id = OLD.id AND status = 'pending')
            OR (to_user_id = OLD.id AND status IN ('pending', 'accepted'))
       )
    UNION
    SELECT sc.order_id AS oid
    FROM "public"."seat_claims" sc
    WHERE sc.user_id = OLD.id AND sc.state IN ('sold', 'waitlist_held')
  ) sub;

  IF cardinality(v_pending_order_ids) = 0
     AND cardinality(v_all_order_ids) = 0
     AND NOT EXISTS (
       SELECT 1 FROM "public"."seat_claims"
       WHERE user_id = OLD.id AND state IN ('sold', 'waitlist_held')
     )
     AND NOT EXISTS (
       SELECT 1 FROM "public"."tickets"
       WHERE holder_id = OLD.id
     )
     AND NOT EXISTS (
       SELECT 1 FROM "public"."ticket_transfers"
       WHERE (from_user_id = OLD.id AND status = 'pending')
          OR (to_user_id = OLD.id AND status IN ('pending', 'accepted'))
     ) THEN
    RETURN OLD;
  END IF;

  -- Step 6: orders (ORDER BY id)
  IF cardinality(v_all_order_ids) > 0 THEN
    FOR v_order IN
      SELECT id
      FROM "public"."orders"
      WHERE id = ANY(v_all_order_ids)
      ORDER BY id
      FOR UPDATE
    LOOP
      NULL;
    END LOOP;
  END IF;

  -- Re-read pending orders after locking so EPQ/concurrent transitions out of pending are never overwritten.
  SELECT COALESCE(ARRAY_AGG(id ORDER BY id), ARRAY[]::integer[])
  INTO v_pending_order_ids
  FROM "public"."orders"
  WHERE id = ANY(v_all_order_ids)
    AND user_id = OLD.id
    AND status = 'pending';

  -- Step 7: payments for pending orders (preserve expire_payment outbox logic from 0006)
  IF cardinality(v_pending_order_ids) > 0 THEN
    FOR v_payment IN
      SELECT id, gateway, gateway_ref
      FROM "public"."payments"
      WHERE order_id = ANY(v_pending_order_ids) AND status = 'open'
      ORDER BY id
      FOR UPDATE
    LOOP
      UPDATE "public"."payments"
      SET status = 'expired'::"public"."payment_status"
      WHERE id = v_payment.id;

      INSERT INTO "public"."outbox" ("kind", "payload", "dedupe_key")
      VALUES (
        'expire_payment'::"public"."outbox_kind",
        jsonb_build_object(
          'paymentId', v_payment.id,
          'gateway', v_payment.gateway,
          'gatewayRef', v_payment.gateway_ref
        ),
        'expire_payment:' || v_payment.id::text
      )
      ON CONFLICT ("dedupe_key") DO NOTHING;
    END LOOP;
  END IF;

  -- Step 9: seats (pending order_items UNION waitlist_held claims)
  SELECT COALESCE(ARRAY_AGG(DISTINCT sid ORDER BY sid), ARRAY[]::integer[])
  INTO v_seat_ids
  FROM (
    SELECT oi.seat_id AS sid
    FROM "public"."order_items" oi
    WHERE cardinality(v_pending_order_ids) > 0
      AND oi.order_id = ANY(v_pending_order_ids)
    UNION
    SELECT sc.seat_id AS sid
    FROM "public"."seat_claims" sc
    WHERE sc.user_id = OLD.id AND sc.state = 'waitlist_held'
  ) sub_s;

  IF cardinality(v_seat_ids) > 0 THEN
    PERFORM id
    FROM "public"."seats"
    WHERE id = ANY(v_seat_ids)
    ORDER BY id
    FOR NO KEY UPDATE;
  END IF;

  -- Step 10: seat_claims (held of pending orders, plus sold and waitlist_held of OLD.id)
  PERFORM 1
  FROM "public"."seat_claims"
  WHERE (cardinality(v_pending_order_ids) > 0 AND order_id = ANY(v_pending_order_ids) AND state = 'held')
     OR (user_id = OLD.id AND state IN ('sold', 'waitlist_held'))
  ORDER BY race_day_id, seat_id
  FOR UPDATE;

  -- Step 11: tickets held by OLD.id UNION tickets in active transfers of OLD.id
  SELECT COALESCE(ARRAY_AGG(DISTINCT tid ORDER BY tid), ARRAY[]::integer[])
  INTO v_ticket_ids
  FROM (
    SELECT id AS tid FROM "public"."tickets" WHERE holder_id = OLD.id
    UNION
    SELECT ticket_id AS tid FROM "public"."ticket_transfers"
    WHERE (from_user_id = OLD.id AND status = 'pending')
       OR (to_user_id = OLD.id AND status IN ('pending', 'accepted'))
  ) sub_t;

  IF cardinality(v_ticket_ids) > 0 THEN
    PERFORM id
    FROM "public"."tickets"
    WHERE id = ANY(v_ticket_ids)
    ORDER BY id
    FOR UPDATE;
  END IF;

  -- Step 12: ticket_transfers (ORDER BY id); historical 'returned' rows are preserved untouched
  PERFORM id
  FROM "public"."ticket_transfers"
  WHERE (from_user_id = OLD.id AND status = 'pending')
     OR (to_user_id = OLD.id AND status IN ('pending', 'accepted'))
  ORDER BY id
  FOR UPDATE;

  v_now := clock_timestamp();

  DELETE FROM "public"."seat_claims"
  WHERE (cardinality(v_pending_order_ids) > 0 AND order_id = ANY(v_pending_order_ids) AND state = 'held')
     OR (user_id = OLD.id AND state = 'waitlist_held');

  IF cardinality(v_pending_order_ids) > 0 THEN
    -- user_id goes in the same statement: a second change to the row in this transaction (ON DELETE SET NULL)
    -- would check every foreign key again and lock the race day after the user.
    UPDATE "public"."orders"
    SET status = CASE
      WHEN expires_at <= v_now THEN 'expired'::"public"."order_status"
      ELSE 'cancelled'::"public"."order_status"
    END,
    user_id = NULL
    WHERE id = ANY(v_pending_order_ids) AND status = 'pending';
  END IF;

  WITH updated_sender AS (
    UPDATE "public"."ticket_transfers"
    SET status = 'cancelled_by_system'::"public"."ticket_transfer_status",
        resolved_at = v_now,
        from_user_id = NULL
    WHERE from_user_id = OLD.id AND status = 'pending'
    RETURNING id
  ),
  updated_recipient AS (
    UPDATE "public"."ticket_transfers"
    SET status = 'cancelled_by_system'::"public"."ticket_transfer_status",
        resolved_at = COALESCE(resolved_at, v_now),
        to_user_id = NULL
    WHERE to_user_id = OLD.id AND status IN ('pending', 'accepted')
    RETURNING id
  )
  SELECT COALESCE(ARRAY_AGG(id), ARRAY[]::integer[])
  INTO v_cancelled_transfer_ids
  FROM (
    SELECT id FROM updated_sender
    UNION
    SELECT id FROM updated_recipient
  ) u;

  IF cardinality(v_cancelled_transfer_ids) > 0 THEN
    UPDATE "public"."outbox"
    SET payload = payload - 'sealedToken'
    WHERE kind = 'transfer_invite_mail'::"public"."outbox_kind"
      AND (payload->>'transferId') = ANY(
        ARRAY(SELECT x::text FROM unnest(v_cancelled_transfer_ids) AS x)
      );
  END IF;

  RETURN OLD;
END;
$$;