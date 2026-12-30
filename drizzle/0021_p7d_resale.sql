CREATE TABLE "resale_listings" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "resale_listings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"ticket_id" integer NOT NULL,
	"race_day_id" integer NOT NULL,
	"stand_id" integer NOT NULL,
	"seat_id" integer NOT NULL,
	"seller_order_id" integer NOT NULL,
	"seller_user_id" text,
	"original_price_minor" integer NOT NULL,
	"ask_price_minor" integer NOT NULL,
	"currency" "currency" NOT NULL,
	"status" "resale_listing_status" DEFAULT 'listed' NOT NULL,
	"held_by_order_id" integer,
	"hold_expires_at" timestamp with time zone,
	"sold_to_order_id" integer,
	"is_demo" boolean DEFAULT false NOT NULL,
	"listed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sold_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "resale_listings_price_cap" CHECK ("resale_listings"."ask_price_minor" > 0 AND "resale_listings"."ask_price_minor" <= "resale_listings"."original_price_minor"),
	CONSTRAINT "resale_listings_held_consistency" CHECK (
		("resale_listings"."status" = 'held' AND "resale_listings"."held_by_order_id" IS NOT NULL AND "resale_listings"."hold_expires_at" IS NOT NULL)
		OR ("resale_listings"."status" <> 'held' AND "resale_listings"."held_by_order_id" IS NULL AND "resale_listings"."hold_expires_at" IS NULL)
	),
	CONSTRAINT "resale_listings_sold_consistency" CHECK (
		("resale_listings"."status" = 'sold' AND "resale_listings"."sold_to_order_id" IS NOT NULL AND "resale_listings"."sold_at" IS NOT NULL)
		OR ("resale_listings"."status" <> 'sold' AND "resale_listings"."sold_to_order_id" IS NULL AND "resale_listings"."sold_at" IS NULL)
	),
	CONSTRAINT "resale_listings_resolved_consistency" CHECK (
		("resale_listings"."status" IN ('listed', 'held') AND "resale_listings"."resolved_at" IS NULL)
		OR ("resale_listings"."status" NOT IN ('listed', 'held') AND "resale_listings"."resolved_at" IS NOT NULL)
	),
	CONSTRAINT "resale_listings_orders_distinct" CHECK (
		("resale_listings"."held_by_order_id" IS NULL OR "resale_listings"."held_by_order_id" <> "resale_listings"."seller_order_id")
		AND ("resale_listings"."sold_to_order_id" IS NULL OR "resale_listings"."sold_to_order_id" <> "resale_listings"."seller_order_id")
	)
);
--> statement-breakpoint
ALTER TABLE "resale_listings" ADD CONSTRAINT "resale_listings_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_listings" ADD CONSTRAINT "resale_listings_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_listings" ADD CONSTRAINT "resale_listings_stand_id_stands_id_fk" FOREIGN KEY ("stand_id") REFERENCES "public"."stands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_listings" ADD CONSTRAINT "resale_listings_seat_id_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."seats"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_listings" ADD CONSTRAINT "resale_listings_seller_order_id_orders_id_fk" FOREIGN KEY ("seller_order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_listings" ADD CONSTRAINT "resale_listings_seller_user_id_users_id_fk" FOREIGN KEY ("seller_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_listings" ADD CONSTRAINT "resale_listings_held_by_order_id_orders_id_fk" FOREIGN KEY ("held_by_order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resale_listings" ADD CONSTRAINT "resale_listings_sold_to_order_id_orders_id_fk" FOREIGN KEY ("sold_to_order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "resale_listings_ticket_active_unique" ON "resale_listings" USING btree ("ticket_id") WHERE "resale_listings"."status" IN ('listed', 'held');--> statement-breakpoint
CREATE UNIQUE INDEX "resale_listings_held_order_unique" ON "resale_listings" USING btree ("held_by_order_id") WHERE "resale_listings"."held_by_order_id" IS NOT NULL AND "resale_listings"."status" = 'held';--> statement-breakpoint
CREATE INDEX "resale_listings_public_browse_idx" ON "resale_listings" USING btree ("race_day_id","stand_id","ask_price_minor" ASC,"id" ASC) WHERE "resale_listings"."status" = 'listed';--> statement-breakpoint
CREATE INDEX "resale_listings_public_recent_idx" ON "resale_listings" USING btree ("listed_at" DESC,"id" DESC) WHERE "resale_listings"."status" = 'listed';--> statement-breakpoint
CREATE INDEX "resale_listings_seller_user_idx" ON "resale_listings" USING btree ("seller_user_id","listed_at" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "resale_listings_seller_order_idx" ON "resale_listings" USING btree ("seller_order_id");--> statement-breakpoint
CREATE INDEX "resale_listings_held_expiry_idx" ON "resale_listings" USING btree ("hold_expires_at") WHERE "resale_listings"."status" = 'held';--> statement-breakpoint
CREATE INDEX "resale_listings_sold_to_order_idx" ON "resale_listings" USING btree ("sold_to_order_id") WHERE "resale_listings"."sold_to_order_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "resale_listings_is_demo_idx" ON "resale_listings" USING btree ("is_demo") WHERE "resale_listings"."is_demo" = true;--> statement-breakpoint
ALTER TABLE "public"."orders" ADD COLUMN "resale_listing_id" integer;--> statement-breakpoint
ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_resale_listing_id_resale_listings_id_fk" FOREIGN KEY ("resale_listing_id") REFERENCES "public"."resale_listings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_resale_listing_idx" ON "public"."orders" ("resale_listing_id") WHERE "resale_listing_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "public"."orders" DROP CONSTRAINT IF EXISTS "orders_package_lottery_exclusive";--> statement-breakpoint
ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_source_exclusive" CHECK (num_nonnulls("package_id", "lottery_entry_id", "resale_listing_id") <= 1);--> statement-breakpoint
-- P7D delete-user trigger: extends 0020_p7b_waitlist (steps >= 6 only; preserves EPQ re-read,
-- expire_payment loop, ticket_transfers cancellation, sealedToken stripping, waitlist_entries cancellation,
-- and CTE DELETE ... RETURNING enqueue advance_waitlist; adds step 13 resale_listings).
-- Never locks steps 1..4 or any other user row. Sets seller_user_id = NULL in the same UPDATE.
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
    UNION
    SELECT rl.seller_order_id AS oid
    FROM "public"."resale_listings" rl
    WHERE (rl.seller_user_id = OLD.id AND rl.status IN ('listed', 'held'))
       OR (cardinality(v_pending_order_ids) > 0
           AND rl.held_by_order_id = ANY(v_pending_order_ids)
           AND rl.status = 'held')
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
       SELECT 1 FROM "public"."resale_listings"
       WHERE seller_user_id = OLD.id AND status IN ('listed', 'held')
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

  -- Step 11: tickets held by OLD.id UNION active transfers UNION resale_listings tickets
  SELECT COALESCE(ARRAY_AGG(DISTINCT tid ORDER BY tid), ARRAY[]::integer[])
  INTO v_ticket_ids
  FROM (
    SELECT id AS tid FROM "public"."tickets" WHERE holder_id = OLD.id
    UNION
    SELECT ticket_id AS tid FROM "public"."ticket_transfers"
    WHERE (from_user_id = OLD.id AND status = 'pending')
       OR (to_user_id = OLD.id AND status IN ('pending', 'accepted'))
    UNION
    SELECT ticket_id AS tid FROM "public"."resale_listings"
    WHERE (seller_user_id = OLD.id AND status IN ('listed', 'held'))
       OR (cardinality(v_pending_order_ids) > 0
           AND held_by_order_id = ANY(v_pending_order_ids)
           AND status = 'held')
  ) sub_t;

  IF cardinality(v_ticket_ids) > 0 THEN
    PERFORM id
    FROM "public"."tickets"
    WHERE id = ANY(v_ticket_ids)
    ORDER BY id
    FOR UPDATE;
  END IF;

  -- Step 12: ticket_transfers (ORDER BY id)
  PERFORM id
  FROM "public"."ticket_transfers"
  WHERE (from_user_id = OLD.id AND status = 'pending')
     OR (to_user_id = OLD.id AND status IN ('pending', 'accepted'))
  ORDER BY id
  FOR UPDATE;

  -- Step 13: resale_listings (never lock buyer user or buyer order)
  PERFORM id
  FROM "public"."resale_listings"
  WHERE (seller_user_id = OLD.id AND status IN ('listed', 'held'))
     OR (cardinality(v_pending_order_ids) > 0
         AND held_by_order_id = ANY(v_pending_order_ids)
         AND status = 'held')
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
    -- user_id goes in the same statement to avoid a second FK re-check by ON DELETE SET NULL.
    UPDATE "public"."orders"
    SET status = CASE
      WHEN expires_at <= v_now THEN 'expired'::"public"."order_status"
      ELSE 'cancelled'::"public"."order_status"
    END,
    user_id = NULL
    WHERE id = ANY(v_pending_order_ids) AND status = 'pending';

    -- Release buyer-held resale listings back to listed (seller's own listings are cancelled below).
    UPDATE "public"."resale_listings"
    SET status = 'listed'::"public"."resale_listing_status",
        held_by_order_id = NULL,
        hold_expires_at = NULL
    WHERE held_by_order_id = ANY(v_pending_order_ids)
      AND status = 'held'
      AND (seller_user_id IS NULL OR seller_user_id <> OLD.id);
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

  -- seller_user_id goes in the same statement to avoid a second FK re-check by ON DELETE SET NULL.
  UPDATE "public"."resale_listings"
  SET status = 'cancelled_by_system'::"public"."resale_listing_status",
      held_by_order_id = NULL,
      hold_expires_at = NULL,
      resolved_at = v_now,
      seller_user_id = NULL
  WHERE seller_user_id = OLD.id
    AND status IN ('listed', 'held');

  IF cardinality(v_wl_ids) > 0 THEN
    UPDATE "public"."waitlist_entries"
    SET status = 'cancelled'::"public"."waitlist_status",
        resolved_at = v_now,
        user_id = NULL
    WHERE id = ANY(v_wl_ids);
  END IF;

  RETURN OLD;
END;
$$;
