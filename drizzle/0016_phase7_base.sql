DROP INDEX IF EXISTS "order_items_order_seat_unique";--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "race_day_id" integer;--> statement-breakpoint
UPDATE "order_items" AS "oi"
SET "race_day_id" = "o"."race_day_id"
FROM "orders" AS "o"
WHERE "o"."id" = "oi"."order_id" AND "oi"."race_day_id" IS NULL;--> statement-breakpoint
ALTER TABLE "order_items" ALTER COLUMN "race_day_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_items_order_day_seat_unique" ON "order_items" USING btree ("order_id","race_day_id","seat_id");--> statement-breakpoint
CREATE INDEX "order_items_day_order_idx" ON "order_items" USING btree ("race_day_id","order_id");--> statement-breakpoint
CREATE INDEX "order_items_order_day_idx" ON "order_items" USING btree ("order_id","race_day_id");--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_id_day_seat_unique" UNIQUE("id","race_day_id","seat_id");--> statement-breakpoint
INSERT INTO "settings" ("key", "value") VALUES
	('transfer_expiry_hours', '48'::jsonb),
	('waitlist_offer_minutes', '30'::jsonb),
	('ballot_claim_hours', '48'::jsonb)
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- Phase 7.0 base delete-user trigger: only locks tables that exist after 0016 (steps >= 6).
-- Feature migrations P7A/P7B/P7D extend this function; P7C adds its own ab_ trigger for step 15.
CREATE OR REPLACE FUNCTION "public"."release_user_holds_before_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_pending_order_ids integer[] := ARRAY[]::integer[];
  v_all_order_ids integer[] := ARRAY[]::integer[];
  v_seat_ids integer[] := ARRAY[]::integer[];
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

  -- Step 11: tickets held by OLD.id
  PERFORM id
  FROM "public"."tickets"
  WHERE holder_id = OLD.id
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

  RETURN OLD;
END;
$$;