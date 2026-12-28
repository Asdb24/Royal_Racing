CREATE TYPE "public"."add_on_kind" AS ENUM('parking', 'meal', 'shuttle');--> statement-breakpoint
CREATE TYPE "public"."invoice_kind" AS ENUM('invoice', 'adjustment');--> statement-breakpoint
CREATE TYPE "public"."outbox_kind" AS ENUM('order_paid_mail', 'late_refund_mail', 'ticket_cancelled_mail', 'send_refund', 'expire_payment');--> statement-breakpoint
CREATE TYPE "public"."payment_gateway" AS ENUM('stripe', 'simulator');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('open', 'succeeded', 'declined', 'expired');--> statement-breakpoint
CREATE TYPE "public"."refund_reason" AS ENUM('customer', 'admin', 'race_day_cancelled', 'late_payment', 'amount_mismatch');--> statement-breakpoint
CREATE TYPE "public"."refund_status" AS ENUM('queued', 'sent', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."ticket_status" AS ENUM('valid', 'used', 'cancelled');--> statement-breakpoint
CREATE TABLE "payment_events" (
	"gateway" "payment_gateway" NOT NULL,
	"event_id" text NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_events_gateway_event_id_pk" PRIMARY KEY("gateway","event_id"),
	CONSTRAINT "payment_events_event_id_non_empty" CHECK (btrim("payment_events"."event_id") <> ''),
	CONSTRAINT "payment_events_type_non_empty" CHECK (btrim("payment_events"."type") <> '')
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "payments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"order_id" integer NOT NULL,
	"gateway" "payment_gateway" NOT NULL,
	"gateway_ref" text NOT NULL,
	"charge_ref" text,
	"amount_minor" integer NOT NULL,
	"currency" "currency" NOT NULL,
	"status" "payment_status" DEFAULT 'open' NOT NULL,
	"card_brand" text,
	"card_last4" text,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_gateway_ref_non_empty" CHECK (btrim("payments"."gateway_ref") <> ''),
	CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount_minor" > 0),
	CONSTRAINT "payments_card_last4_format" CHECK ("payments"."card_last4" IS NULL OR "payments"."card_last4" ~ '^[0-9]{4}$'),
	CONSTRAINT "payments_succeeded_requires_paid_at" CHECK ("payments"."status" <> 'succeeded' OR "payments"."paid_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "refunds_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"payment_id" integer NOT NULL,
	"order_id" integer NOT NULL,
	"amount_minor" integer NOT NULL,
	"reason" "refund_reason" NOT NULL,
	"note" text,
	"key" text NOT NULL,
	"status" "refund_status" DEFAULT 'queued' NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"gateway_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_key_unique" UNIQUE("key"),
	CONSTRAINT "refunds_amount_positive" CHECK ("refunds"."amount_minor" > 0),
	CONSTRAINT "refunds_key_non_empty" CHECK (btrim("refunds"."key") <> ''),
	CONSTRAINT "refunds_attempt_positive" CHECK ("refunds"."attempt" >= 1)
);
--> statement-breakpoint
CREATE TABLE "add_ons" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "add_ons_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" "add_on_kind" NOT NULL,
	"name_en" text NOT NULL,
	"name_ja" text NOT NULL,
	"name_vi" text NOT NULL,
	CONSTRAINT "add_ons_names_non_empty" CHECK (btrim("add_ons"."name_en") <> '' AND btrim("add_ons"."name_ja") <> '' AND btrim("add_ons"."name_vi") <> '')
);
--> statement-breakpoint
CREATE TABLE "order_add_ons" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "order_add_ons_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"order_id" integer NOT NULL,
	"race_day_add_on_id" integer NOT NULL,
	"quantity" integer NOT NULL,
	"unit_minor" integer NOT NULL,
	"currency" "currency" NOT NULL,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "order_add_ons_quantity_positive" CHECK ("order_add_ons"."quantity" > 0),
	CONSTRAINT "order_add_ons_unit_positive" CHECK ("order_add_ons"."unit_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "race_day_add_ons" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "race_day_add_ons_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"race_day_id" integer NOT NULL,
	"add_on_id" integer NOT NULL,
	"price_minor" integer NOT NULL,
	"currency" "currency" NOT NULL,
	"capacity" integer NOT NULL,
	CONSTRAINT "race_day_add_ons_price_positive" CHECK ("race_day_add_ons"."price_minor" > 0),
	CONSTRAINT "race_day_add_ons_capacity_non_negative" CHECK ("race_day_add_ons"."capacity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tickets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"code" text NOT NULL,
	"order_id" integer NOT NULL,
	"order_item_id" integer NOT NULL,
	"race_day_id" integer NOT NULL,
	"seat_id" integer NOT NULL,
	"holder_id" text,
	"status" "ticket_status" DEFAULT 'valid' NOT NULL,
	"qr_version" integer DEFAULT 1 NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tickets_code_unique" UNIQUE("code"),
	CONSTRAINT "tickets_code_format" CHECK ("tickets"."code" ~ '^T[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{11}$'),
	CONSTRAINT "tickets_qr_version_positive" CHECK ("tickets"."qr_version" >= 1),
	CONSTRAINT "tickets_cancelled_at_consistency" CHECK (("tickets"."status" = 'cancelled' AND "tickets"."cancelled_at" IS NOT NULL) OR ("tickets"."status" <> 'cancelled' AND "tickets"."cancelled_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "invoice_counters" (
	"year" integer PRIMARY KEY NOT NULL,
	"last" integer NOT NULL,
	CONSTRAINT "invoice_counters_year_range" CHECK ("invoice_counters"."year" BETWEEN 2000 AND 9999),
	CONSTRAINT "invoice_counters_last_non_negative" CHECK ("invoice_counters"."last" >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "invoices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"number" text NOT NULL,
	"year" integer NOT NULL,
	"seq" integer NOT NULL,
	"kind" "invoice_kind" NOT NULL,
	"original_id" integer,
	"order_id" integer NOT NULL,
	"refund_id" integer,
	"snapshot" jsonb NOT NULL,
	"total_minor" integer NOT NULL,
	"currency" "currency" NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_number_unique" UNIQUE("number"),
	CONSTRAINT "invoices_number_format" CHECK ("invoices"."number" ~ '^RR-[0-9]{4}-[0-9]{6}$'),
	CONSTRAINT "invoices_year_range" CHECK ("invoices"."year" BETWEEN 2000 AND 9999),
	CONSTRAINT "invoices_seq_positive" CHECK ("invoices"."seq" >= 1),
	CONSTRAINT "invoices_kind_refs" CHECK (("invoices"."kind" = 'invoice' AND "invoices"."original_id" IS NULL AND "invoices"."refund_id" IS NULL AND "invoices"."total_minor" >= 0) OR ("invoices"."kind" = 'adjustment' AND "invoices"."original_id" IS NOT NULL AND "invoices"."refund_id" IS NOT NULL AND "invoices"."total_minor" <= 0))
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "outbox_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" "outbox_kind" NOT NULL,
	"payload" jsonb NOT NULL,
	"dedupe_key" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"done_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_dedupeKey_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "outbox_dedupe_key_non_empty" CHECK (btrim("outbox"."dedupe_key") <> ''),
	CONSTRAINT "outbox_attempts_non_negative" CHECK ("outbox"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "race_days" ADD COLUMN "refund_policy" jsonb DEFAULT '{"fullBeforeHours":168,"partialBeforeHours":48,"partialBps":5000}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "add_ons_minor" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tax_rate_bps" integer;--> statement-breakpoint
UPDATE "orders" SET "tax_rate_bps" = CASE WHEN "currency" = 'JPY' THEN 1000 ELSE 600 END WHERE "tax_rate_bps" IS NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "tax_rate_bps" SET DEFAULT 600;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "tax_rate_bps" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "billing" jsonb;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_add_ons" ADD CONSTRAINT "order_add_ons_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_add_ons" ADD CONSTRAINT "order_add_ons_race_day_add_on_id_race_day_add_ons_id_fk" FOREIGN KEY ("race_day_add_on_id") REFERENCES "public"."race_day_add_ons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_day_add_ons" ADD CONSTRAINT "race_day_add_ons_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_day_add_ons" ADD CONSTRAINT "race_day_add_ons_add_on_id_add_ons_id_fk" FOREIGN KEY ("add_on_id") REFERENCES "public"."add_ons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_seat_id_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."seats"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_holder_id_users_id_fk" FOREIGN KEY ("holder_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_original_id_invoices_id_fk" FOREIGN KEY ("original_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_gateway_ref_unique" ON "payments" USING btree ("gateway","gateway_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_order_open_unique" ON "payments" USING btree ("order_id") WHERE "payments"."status" = 'open';--> statement-breakpoint
CREATE INDEX "payments_order_idx" ON "payments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "refunds_payment_idx" ON "refunds" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "refunds_order_idx" ON "refunds" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "refunds_status_idx" ON "refunds" USING btree ("status");--> statement-breakpoint
CREATE INDEX "refunds_gateway_ref_idx" ON "refunds" USING btree ("gateway_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "order_add_ons_order_addon_unique" ON "order_add_ons" USING btree ("order_id","race_day_add_on_id");--> statement-breakpoint
CREATE INDEX "order_add_ons_addon_idx" ON "order_add_ons" USING btree ("race_day_add_on_id");--> statement-breakpoint
CREATE UNIQUE INDEX "race_day_add_ons_day_addon_unique" ON "race_day_add_ons" USING btree ("race_day_id","add_on_id");--> statement-breakpoint
CREATE INDEX "race_day_add_ons_day_idx" ON "race_day_add_ons" USING btree ("race_day_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_order_item_unique" ON "tickets" USING btree ("order_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_active_day_seat_unique" ON "tickets" USING btree ("race_day_id","seat_id") WHERE "tickets"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "tickets_order_idx" ON "tickets" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "tickets_holder_idx" ON "tickets" USING btree ("holder_id");--> statement-breakpoint
CREATE INDEX "tickets_race_day_status_idx" ON "tickets" USING btree ("race_day_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_year_seq_unique" ON "invoices" USING btree ("year","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_order_sale_unique" ON "invoices" USING btree ("order_id") WHERE "invoices"."kind" = 'invoice';--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_refund_unique" ON "invoices" USING btree ("refund_id") WHERE "invoices"."refund_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "invoices_order_idx" ON "invoices" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "outbox_pending_next_attempt_idx" ON "outbox" USING btree ("next_attempt_at") WHERE "outbox"."done_at" IS NULL;--> statement-breakpoint
ALTER TABLE "race_days" ADD CONSTRAINT "race_days_refund_policy_valid" CHECK (jsonb_typeof("race_days"."refund_policy") = 'object' AND jsonb_typeof("race_days"."refund_policy"->'fullBeforeHours') = 'number' AND jsonb_typeof("race_days"."refund_policy"->'partialBeforeHours') = 'number' AND jsonb_typeof("race_days"."refund_policy"->'partialBps') = 'number' AND ("race_days"."refund_policy"->>'fullBeforeHours')::numeric >= ("race_days"."refund_policy"->>'partialBeforeHours')::numeric AND ("race_days"."refund_policy"->>'partialBeforeHours')::numeric >= 0 AND ("race_days"."refund_policy"->>'partialBps')::numeric BETWEEN 0 AND 10000);--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_add_ons_non_negative" CHECK ("orders"."add_ons_minor" >= 0);--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_total_covers_add_ons" CHECK ("orders"."total_minor" >= "orders"."add_ons_minor");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_tax_rate_range" CHECK ("orders"."tax_rate_bps" BETWEEN 0 AND 100000);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."prevent_invoice_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'invoices table is immutable; % is not permitted', TG_OP;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "invoices_no_update"
BEFORE UPDATE OR DELETE ON "public"."invoices"
FOR EACH ROW
EXECUTE FUNCTION "public"."prevent_invoice_mutation"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."release_user_holds_before_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_order_ids integer[] := ARRAY[]::integer[];
  v_order record;
  v_payment record;
  v_now timestamptz;
BEGIN
  FOR v_order IN
    SELECT id
    FROM "public"."orders"
    WHERE user_id = OLD.id AND status = 'pending'
    ORDER BY id
    FOR UPDATE
  LOOP
    v_order_ids := array_append(v_order_ids, v_order.id);
  END LOOP;

  IF cardinality(v_order_ids) = 0 THEN
    RETURN OLD;
  END IF;

  FOR v_payment IN
    SELECT id, gateway, gateway_ref
    FROM "public"."payments"
    WHERE order_id = ANY(v_order_ids) AND status = 'open'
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

  PERFORM id
  FROM "public"."seats"
  WHERE id IN (
    SELECT seat_id
    FROM "public"."order_items"
    WHERE order_id = ANY(v_order_ids)
  )
  ORDER BY id
  FOR NO KEY UPDATE;

  v_now := clock_timestamp();

  DELETE FROM "public"."seat_claims"
  WHERE order_id = ANY(v_order_ids) AND state = 'held';

  UPDATE "public"."orders"
  SET status = CASE
    WHEN expires_at <= v_now THEN 'expired'::"public"."order_status"
    ELSE 'cancelled'::"public"."order_status"
  END
  WHERE id = ANY(v_order_ids);

  RETURN OLD;
END;
$$;--> statement-breakpoint
INSERT INTO "settings" ("key", "value") VALUES
	('refund_policy', '{"fullBeforeHours":168,"partialBeforeHours":48,"partialBps":5000}'::jsonb),
	('tax_rate_jp_bps', '1000'::jsonb),
	('tax_rate_us_bps', '600'::jsonb),
	('seller_info', '{"name":{"en":"Royal Racing (Demo)","ja":"Royal Racing（デモ）","vi":"Royal Racing (Demo)"},"address":{"en":"123 Demo Trackside Ave, Louisville, KY 40208, USA","ja":"東京都府中市デモ1-1-1（架空住所）","vi":"123 Đường Demo, Quận Hoàn Kiếm, Hà Nội"},"supportEmail":"support@royal-racing.example"}'::jsonb)
ON CONFLICT ("key") DO NOTHING;