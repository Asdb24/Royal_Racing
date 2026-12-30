CREATE TYPE "public"."check_in_result" AS ENUM('admitted', 'already_used', 'wrong_day', 'invalid');--> statement-breakpoint
CREATE TABLE "import_previews" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "import_previews_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"token" text NOT NULL,
	"actor_id" text NOT NULL,
	"dataset_type" text NOT NULL,
	"season" integer,
	"file_name" text NOT NULL,
	"original_filename" text NOT NULL,
	"content_hash" text NOT NULL,
	"csv_content" text,
	"db_state_hash" text NOT NULL,
	"retire_missing" boolean DEFAULT false NOT NULL,
	"overwrite_admin_edits" boolean DEFAULT false NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "import_previews_token_unique" UNIQUE("token"),
	CONSTRAINT "import_previews_token_non_empty" CHECK (btrim("import_previews"."token") <> ''),
	CONSTRAINT "import_previews_dataset_type_non_empty" CHECK (btrim("import_previews"."dataset_type") <> ''),
	CONSTRAINT "import_previews_file_name_non_empty" CHECK (btrim("import_previews"."file_name") <> ''),
	CONSTRAINT "import_previews_content_hash_non_empty" CHECK (btrim("import_previews"."content_hash") <> ''),
	CONSTRAINT "import_previews_db_state_hash_non_empty" CHECK (btrim("import_previews"."db_state_hash") <> ''),
	CONSTRAINT "import_previews_expires_after_created" CHECK ("import_previews"."expires_at" > "import_previews"."created_at")
);
--> statement-breakpoint
CREATE TABLE "check_ins" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "check_ins_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"ticket_id" integer,
	"race_day_id" integer NOT NULL,
	"staff_id" text,
	"gate" text NOT NULL,
	"result" "check_in_result" NOT NULL,
	"reason" text NOT NULL,
	"scan_id" text,
	"checked_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "check_ins_gate_non_empty" CHECK (btrim("check_ins"."gate") <> '' AND length("check_ins"."gate") <= 64),
	CONSTRAINT "check_ins_reason_non_empty" CHECK (btrim("check_ins"."reason") <> ''),
	CONSTRAINT "check_ins_admitted_requires_ticket" CHECK ("check_ins"."result" <> 'admitted' OR "check_ins"."ticket_id" IS NOT NULL),
	CONSTRAINT "check_ins_scan_id_non_empty" CHECK ("check_ins"."scan_id" IS NULL OR (btrim("check_ins"."scan_id") <> '' AND length("check_ins"."scan_id") <= 128))
);
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "edited_by_admin_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "horses" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "horses" ADD COLUMN "edited_by_admin_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jockeys" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "jockeys" ADD COLUMN "edited_by_admin_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "edited_by_admin_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "race_days" ADD COLUMN "gate_open" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "succeeded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "last_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "import_previews" ADD CONSTRAINT "import_previews_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_staff_id_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_previews_actor_created_idx" ON "import_previews" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "import_previews_expires_idx" ON "import_previews" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "import_previews_consumed_idx" ON "import_previews" USING btree ("consumed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "check_ins_ticket_admitted_unique" ON "check_ins" USING btree ("ticket_id") WHERE "check_ins"."result" = 'admitted' AND "check_ins"."ticket_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "check_ins_scan_id_unique" ON "check_ins" USING btree ("scan_id") WHERE "check_ins"."scan_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "check_ins_ticket_idx" ON "check_ins" USING btree ("ticket_id","checked_in_at");--> statement-breakpoint
CREATE INDEX "check_ins_race_day_result_idx" ON "check_ins" USING btree ("race_day_id","result");--> statement-breakpoint
CREATE INDEX "race_days_gate_open_idx" ON "race_days" USING btree ("gate_open","on_date") WHERE "race_days"."gate_open" = true;--> statement-breakpoint
CREATE INDEX "orders_created_id_idx" ON "orders" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "orders_status_created_id_idx" ON "orders" USING btree ("status","created_at","id");--> statement-breakpoint
CREATE INDEX "orders_race_day_created_id_idx" ON "orders" USING btree ("race_day_id","created_at","id");--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_version_positive" CHECK ("venues"."version" >= 1);--> statement-breakpoint
ALTER TABLE "horses" ADD CONSTRAINT "horses_version_positive" CHECK ("horses"."version" >= 1);--> statement-breakpoint
ALTER TABLE "jockeys" ADD CONSTRAINT "jockeys_version_positive" CHECK ("jockeys"."version" >= 1);--> statement-breakpoint
ALTER TABLE "venue_events" ADD CONSTRAINT "venue_events_version_positive" CHECK ("venue_events"."version" >= 1);--> statement-breakpoint
UPDATE "refunds" SET "succeeded_at" = "sent"."done_at"
FROM (
	SELECT "payload"->>'refundId' AS "refund_id", max("done_at") AS "done_at"
	FROM "outbox" WHERE "kind" = 'send_refund' AND "done_at" IS NOT NULL GROUP BY 1
) AS "sent"
WHERE "refunds"."status" = 'succeeded' AND "sent"."refund_id" = "refunds"."id"::text;--> statement-breakpoint
-- Refunds paid before their time was recorded keep an empty time, and stay editable. Newer ones must have it.
CREATE OR REPLACE FUNCTION "public"."require_refund_succeeded_at"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'succeeded' AND OLD.succeeded_at IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'refunds_succeeded_requires_succeeded_at: refund % has no time of payment', NEW.id
    USING ERRCODE = '23514', CONSTRAINT = 'refunds_succeeded_requires_succeeded_at';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "refunds_succeeded_requires_succeeded_at"
BEFORE INSERT OR UPDATE ON "public"."refunds"
FOR EACH ROW
WHEN (NEW.status = 'succeeded' AND NEW.succeeded_at IS NULL)
EXECUTE FUNCTION "public"."require_refund_succeeded_at"();
