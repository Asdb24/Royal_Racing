CREATE TABLE "waitlist_entries" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "waitlist_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"race_day_id" integer NOT NULL,
	"stand_id" integer NOT NULL,
	"venue_id" integer NOT NULL,
	"user_id" text,
	"quantity" integer NOT NULL,
	"status" "waitlist_status" DEFAULT 'waiting' NOT NULL,
	"offered_price_minor" integer,
	"currency" "currency" NOT NULL,
	"offer_expires_at" timestamp with time zone,
	"order_id" integer,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "waitlist_entries_qty_range" CHECK ("waitlist_entries"."quantity" BETWEEN 1 AND 20),
	CONSTRAINT "waitlist_entries_price_positive" CHECK ("waitlist_entries"."offered_price_minor" IS NULL OR "waitlist_entries"."offered_price_minor" > 0),
	CONSTRAINT "waitlist_entries_state_consistency" CHECK (
		("waitlist_entries"."status" = 'waiting' AND "waitlist_entries"."offered_price_minor" IS NULL AND "waitlist_entries"."offer_expires_at" IS NULL AND "waitlist_entries"."order_id" IS NULL AND "waitlist_entries"."resolved_at" IS NULL)
		OR ("waitlist_entries"."status" = 'offered' AND "waitlist_entries"."offered_price_minor" IS NOT NULL AND "waitlist_entries"."offer_expires_at" IS NOT NULL AND "waitlist_entries"."order_id" IS NULL AND "waitlist_entries"."resolved_at" IS NULL AND "waitlist_entries"."user_id" IS NOT NULL)
		OR ("waitlist_entries"."status" = 'claimed' AND "waitlist_entries"."offered_price_minor" IS NOT NULL AND "waitlist_entries"."offer_expires_at" IS NOT NULL AND "waitlist_entries"."order_id" IS NOT NULL AND "waitlist_entries"."resolved_at" IS NOT NULL)
		OR ("waitlist_entries"."status" IN ('expired', 'cancelled', 'skipped_limit') AND "waitlist_entries"."resolved_at" IS NOT NULL)
	)
);
--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_race_day_venue_fk" FOREIGN KEY ("race_day_id","venue_id") REFERENCES "public"."race_days"("id","venue_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_stand_venue_fk" FOREIGN KEY ("stand_id","venue_id") REFERENCES "public"."stands"("id","venue_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_venue_currency_fk" FOREIGN KEY ("venue_id","currency") REFERENCES "public"."venues"("id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_user_day_stand_active_unique" ON "waitlist_entries" USING btree ("user_id","race_day_id","stand_id") WHERE "waitlist_entries"."status" IN ('waiting', 'offered') AND "waitlist_entries"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "waitlist_entries_queue_idx" ON "waitlist_entries" USING btree ("race_day_id","stand_id","id") WHERE "waitlist_entries"."status" = 'waiting';--> statement-breakpoint
CREATE INDEX "waitlist_entries_offer_expiry_idx" ON "waitlist_entries" USING btree ("status","offer_expires_at") WHERE "waitlist_entries"."status" = 'offered';--> statement-breakpoint
CREATE INDEX "waitlist_entries_order_idx" ON "waitlist_entries" USING btree ("order_id") WHERE "waitlist_entries"."order_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "waitlist_entries_user_idx" ON "waitlist_entries" USING btree ("user_id","created_at" DESC) WHERE "waitlist_entries"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "waitlist_entries_is_demo_idx" ON "waitlist_entries" USING btree ("is_demo") WHERE "waitlist_entries"."is_demo" = true;--> statement-breakpoint
ALTER TABLE "public"."seat_claims" ALTER COLUMN "order_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "public"."seat_claims" ADD COLUMN "waitlist_entry_id" integer;--> statement-breakpoint
ALTER TABLE "public"."seat_claims" ADD CONSTRAINT "seat_claims_waitlist_entry_id_waitlist_entries_id_fk" FOREIGN KEY ("waitlist_entry_id") REFERENCES "public"."waitlist_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public"."seat_claims" DROP CONSTRAINT "seat_claims_held_expiry_consistency";--> statement-breakpoint
ALTER TABLE "public"."seat_claims" DROP CONSTRAINT "seat_claims_held_requires_user";--> statement-breakpoint
ALTER TABLE "public"."seat_claims" ADD CONSTRAINT "seat_claims_state_consistency" CHECK (
	("seat_claims"."state" = 'held' AND "seat_claims"."order_id" IS NOT NULL AND "seat_claims"."waitlist_entry_id" IS NULL AND "seat_claims"."user_id" IS NOT NULL AND "seat_claims"."expires_at" IS NOT NULL)
	OR ("seat_claims"."state" NOT IN ('held', 'sold') AND "seat_claims"."order_id" IS NULL AND "seat_claims"."waitlist_entry_id" IS NOT NULL AND "seat_claims"."user_id" IS NOT NULL AND "seat_claims"."expires_at" IS NOT NULL)
	OR ("seat_claims"."state" = 'sold' AND "seat_claims"."order_id" IS NOT NULL AND "seat_claims"."waitlist_entry_id" IS NULL AND "seat_claims"."expires_at" IS NULL)
);--> statement-breakpoint
CREATE INDEX "seat_claims_waitlist_entry_idx" ON "public"."seat_claims" USING btree ("waitlist_entry_id") WHERE "waitlist_entry_id" IS NOT NULL;--> statement-breakpoint
INSERT INTO "public"."settings" ("key", "value") VALUES ('waitlist_offer_minutes', '30'::jsonb) ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- P7B delete-user trigger: extends 0017_p7a_transfer (steps >= 6 only; preserves EPQ re-read,
-- expire_payment loop, ticket_transfers cancellation, sealedToken stripping; adds step 14 waitlist_entries
-- and CTE DELETE ... RETURNING enqueue advance_waitlist). Never locks steps 1..4.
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
  v_wl_ids integer[] := ARRAY[]::integer[];
  v_order record;
  v_payment record;
  r record;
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
     )
     AND NOT EXISTS (
       SELECT 1 FROM "public"."waitlist_entries"
       WHERE user_id = OLD.id AND status IN ('waiting', 'offered')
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

  -- Step 14: waitlist_entries (ORDER BY id)
  SELECT COALESCE(ARRAY_AGG(id ORDER BY id), ARRAY[]::integer[])
  INTO v_wl_ids
  FROM (
    SELECT id
    FROM "public"."waitlist_entries"
    WHERE user_id = OLD.id AND status IN ('waiting', 'offered')
    ORDER BY id
    FOR UPDATE
  ) wl;

  v_now := clock_timestamp();

  FOR r IN
    WITH deleted AS (
      DELETE FROM "public"."seat_claims"
      WHERE (cardinality(v_pending_order_ids) > 0 AND order_id = ANY(v_pending_order_ids) AND state = 'held')
         OR (user_id = OLD.id AND state = 'waitlist_held')
      RETURNING race_day_id, seat_id
    )
    SELECT DISTINCT d.race_day_id, s.stand_id
    FROM deleted d
    JOIN "public"."seats" s ON s.id = d.seat_id
    WHERE EXISTS (
      SELECT 1 FROM "public"."waitlist_entries" we
      WHERE we.race_day_id = d.race_day_id
        AND we.stand_id = s.stand_id
        AND we.status = 'waiting'
        AND we.is_demo = OLD.is_demo
    )
    ORDER BY d.race_day_id, s.stand_id
  LOOP
    INSERT INTO "public"."outbox" ("kind", "payload", "dedupe_key")
    VALUES (
      'advance_waitlist'::"public"."outbox_kind",
      jsonb_build_object('raceDayId', r.race_day_id, 'standId', r.stand_id, 'isDemo', OLD.is_demo),
      'advance_waitlist:' || r.race_day_id || ':' || r.stand_id || ':user_del:' || OLD.id
    )
    ON CONFLICT ("dedupe_key") DO NOTHING;
  END LOOP;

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

  IF cardinality(v_wl_ids) > 0 THEN
    -- user_id goes in the same statement to avoid a second FK re-check by ON DELETE SET NULL.
    UPDATE "public"."waitlist_entries"
    SET status = 'cancelled'::"public"."waitlist_status",
        resolved_at = v_now,
        user_id = NULL
    WHERE id = ANY(v_wl_ids);
  END IF;

  RETURN OLD;
END;
$$;
