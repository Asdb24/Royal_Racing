CREATE OR REPLACE FUNCTION "public"."is_valid_stand_capacities"("p_caps" jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_caps IS NULL THEN true
    WHEN jsonb_typeof(p_caps) <> 'object' THEN false
    ELSE NOT EXISTS (
      SELECT 1
      FROM jsonb_each(p_caps) AS e(k, v)
      WHERE e.k !~ '^[1-9][0-9]*$'
        OR jsonb_typeof(e.v) <> 'number'
        OR (e.v::text) !~ '^[0-9]+$'
    )
  END;
$$;--> statement-breakpoint
CREATE TABLE "lotteries" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lotteries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"race_day_id" integer NOT NULL,
	"status" "lottery_status" DEFAULT 'scheduled' NOT NULL,
	"registration_opens_at" timestamp with time zone NOT NULL,
	"registration_closes_at" timestamp with time zone NOT NULL,
	"claim_window_hours" integer DEFAULT 48 NOT NULL,
	"claim_ends_at" timestamp with time zone,
	"seed_commitment" text NOT NULL,
	"seed_secret_ciphertext" text NOT NULL,
	"seed_revealed" text,
	"entries_digest" text,
	"stand_capacities" jsonb,
	"drawn_at" timestamp with time zone,
	"drawn_by_actor_id" text,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lotteries_race_day_id_unique" UNIQUE("race_day_id"),
	CONSTRAINT "lotteries_id_race_day_unique" UNIQUE("id","race_day_id"),
	CONSTRAINT "lotteries_registration_window_valid" CHECK ("lotteries"."registration_closes_at" > "lotteries"."registration_opens_at"),
	CONSTRAINT "lotteries_claim_window_hours_range" CHECK ("lotteries"."claim_window_hours" BETWEEN 1 AND 168),
	CONSTRAINT "lotteries_seed_commitment_hex" CHECK ("lotteries"."seed_commitment" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "lotteries_seed_ciphertext_format" CHECK ("lotteries"."seed_secret_ciphertext" ~ '^(v1:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]{128}|v2:[a-z0-9_-]{1,16}:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]{128})$'),
	CONSTRAINT "lotteries_drawn_by_non_empty" CHECK ("lotteries"."drawn_by_actor_id" IS NULL OR btrim("lotteries"."drawn_by_actor_id") <> ''),
	CONSTRAINT "lotteries_claim_ends_at_required" CHECK ("lotteries"."status" <> 'claim_window' OR "lotteries"."claim_ends_at" IS NOT NULL),
	CONSTRAINT "lotteries_stand_capacities_non_negative" CHECK ("public"."is_valid_stand_capacities"("lotteries"."stand_capacities")),
	CONSTRAINT "lotteries_reveal_consistency" CHECK (
		(
			"lotteries"."status" IN ('claim_window', 'completed')
			AND "lotteries"."seed_revealed" IS NOT NULL AND "lotteries"."seed_revealed" ~ '^[a-f0-9]{64}$'
			AND "lotteries"."entries_digest" IS NOT NULL AND "lotteries"."entries_digest" ~ '^[a-f0-9]{64}$'
			AND "lotteries"."stand_capacities" IS NOT NULL AND jsonb_typeof("lotteries"."stand_capacities") = 'object'
			AND "lotteries"."drawn_at" IS NOT NULL
		) OR (
			"lotteries"."status" IN ('scheduled', 'open')
			AND "lotteries"."seed_revealed" IS NULL
			AND "lotteries"."entries_digest" IS NULL
			AND "lotteries"."stand_capacities" IS NULL
			AND "lotteries"."drawn_at" IS NULL
		) OR (
			"lotteries"."status" = 'cancelled'
			AND (
				("lotteries"."seed_revealed" IS NULL AND "lotteries"."entries_digest" IS NULL AND "lotteries"."stand_capacities" IS NULL AND "lotteries"."drawn_at" IS NULL)
				OR (
					"lotteries"."seed_revealed" IS NOT NULL AND "lotteries"."seed_revealed" ~ '^[a-f0-9]{64}$'
					AND "lotteries"."entries_digest" IS NOT NULL AND "lotteries"."entries_digest" ~ '^[a-f0-9]{64}$'
					AND "lotteries"."stand_capacities" IS NOT NULL AND jsonb_typeof("lotteries"."stand_capacities") = 'object'
					AND "lotteries"."drawn_at" IS NOT NULL
				)
			)
		)
	)
);--> statement-breakpoint
ALTER TABLE "lotteries" ADD CONSTRAINT "lotteries_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lotteries_status_opens_idx" ON "lotteries" USING btree ("status","registration_opens_at") WHERE "lotteries"."status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "lotteries_status_closes_idx" ON "lotteries" USING btree ("status","registration_closes_at") WHERE "lotteries"."status" IN ('scheduled', 'open');--> statement-breakpoint
CREATE INDEX "lotteries_status_claim_ends_idx" ON "lotteries" USING btree ("status","claim_ends_at") WHERE "lotteries"."status" = 'claim_window';--> statement-breakpoint
CREATE INDEX "lotteries_is_demo_idx" ON "lotteries" USING btree ("is_demo") WHERE "lotteries"."is_demo" = true;--> statement-breakpoint
CREATE TABLE "lottery_entries" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lottery_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"lottery_id" integer NOT NULL,
	"race_day_id" integer NOT NULL,
	"stand_id" integer NOT NULL,
	"venue_id" integer NOT NULL,
	"user_id" text,
	"quantity" integer NOT NULL,
	"status" "lottery_entry_status" DEFAULT 'submitted' NOT NULL,
	"draw_rank" text,
	"claim_expires_at" timestamp with time zone,
	"order_id" integer,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', clock_timestamp()) NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "lottery_entries_quantity_range" CHECK ("lottery_entries"."quantity" BETWEEN 1 AND 20),
	CONSTRAINT "lottery_entries_draw_rank_hex" CHECK ("lottery_entries"."draw_rank" IS NULL OR "lottery_entries"."draw_rank" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "lottery_entries_pre_draw_fields" CHECK ("lottery_entries"."status" NOT IN ('submitted', 'withdrawn') OR ("lottery_entries"."draw_rank" IS NULL AND "lottery_entries"."claim_expires_at" IS NULL AND "lottery_entries"."order_id" IS NULL)),
	CONSTRAINT "lottery_entries_post_draw_rank_required" CHECK ("lottery_entries"."status" NOT IN ('won', 'lost', 'claimed', 'expired') OR "lottery_entries"."draw_rank" IS NOT NULL),
	CONSTRAINT "lottery_entries_winner_expiry_required" CHECK ("lottery_entries"."status" NOT IN ('won', 'claimed', 'expired') OR "lottery_entries"."claim_expires_at" IS NOT NULL),
	CONSTRAINT "lottery_entries_lost_no_expiry" CHECK ("lottery_entries"."status" <> 'lost' OR ("lottery_entries"."claim_expires_at" IS NULL AND "lottery_entries"."order_id" IS NULL)),
	CONSTRAINT "lottery_entries_claimed_requires_order" CHECK ("lottery_entries"."status" <> 'claimed' OR "lottery_entries"."order_id" IS NOT NULL)
);--> statement-breakpoint
ALTER TABLE "lottery_entries" ADD CONSTRAINT "lottery_entries_lottery_id_lotteries_id_fk" FOREIGN KEY ("lottery_id") REFERENCES "public"."lotteries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lottery_entries" ADD CONSTRAINT "lottery_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lottery_entries" ADD CONSTRAINT "lottery_entries_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lottery_entries" ADD CONSTRAINT "lottery_entries_race_day_venue_fk" FOREIGN KEY ("race_day_id","venue_id") REFERENCES "public"."race_days"("id","venue_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lottery_entries" ADD CONSTRAINT "lottery_entries_stand_venue_fk" FOREIGN KEY ("stand_id","venue_id") REFERENCES "public"."stands"("id","venue_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lottery_entries" ADD CONSTRAINT "lottery_entries_lottery_race_day_fk" FOREIGN KEY ("lottery_id","race_day_id") REFERENCES "public"."lotteries"("id","race_day_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lottery_entries_one_per_user_unique" ON "lottery_entries" USING btree ("lottery_id","user_id") WHERE "lottery_entries"."status" NOT IN ('withdrawn', 'cancelled') AND "lottery_entries"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "lottery_entries_lottery_stand_status_idx" ON "lottery_entries" USING btree ("lottery_id","stand_id","status");--> statement-breakpoint
CREATE INDEX "lottery_entries_lottery_rank_idx" ON "lottery_entries" USING btree ("lottery_id","draw_rank","id") WHERE "lottery_entries"."draw_rank" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "lottery_entries_user_created_idx" ON "lottery_entries" USING btree ("user_id","created_at") WHERE "lottery_entries"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "lottery_entries_is_demo_idx" ON "lottery_entries" USING btree ("is_demo") WHERE "lottery_entries"."is_demo" = true;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "lottery_entry_id" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_lottery_entry_id_fk" FOREIGN KEY ("lottery_entry_id") REFERENCES "public"."lottery_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_lottery_entry_paid_unique" ON "orders" USING btree ("lottery_entry_id") WHERE "orders"."lottery_entry_id" IS NOT NULL AND "orders"."status" IN ('paid', 'partially_refunded', 'refunded');--> statement-breakpoint
CREATE INDEX "orders_lottery_entry_idx" ON "orders" USING btree ("lottery_entry_id") WHERE "orders"."lottery_entry_id" IS NOT NULL;--> statement-breakpoint
INSERT INTO "settings" ("key", "value") VALUES ('ballot_claim_hours', '48'::jsonb) ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
-- Step 15 only: never lock steps 1..4 (race_days, packages, lotteries, race_day_stands) inside BEFORE DELETE ON users.
CREATE OR REPLACE FUNCTION "public"."cancel_user_lottery_entries_before_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_entry_ids integer[] := ARRAY[]::integer[];
  v_entry record;
  v_now timestamptz;
BEGIN
  FOR v_entry IN
    SELECT id
    FROM "public"."lottery_entries"
    WHERE user_id = OLD.id
      AND status IN ('submitted', 'won')
    ORDER BY id
    FOR UPDATE
  LOOP
    v_entry_ids := array_append(v_entry_ids, v_entry.id);
  END LOOP;

  IF cardinality(v_entry_ids) > 0 THEN
    v_now := clock_timestamp();
    -- user_id goes in the same statement: a second change to the row in this transaction (ON DELETE SET NULL)
    -- would check every foreign key again and lock the race day after the user.
    UPDATE "public"."lottery_entries"
    SET
      status = 'cancelled'::"public"."lottery_entry_status",
      resolved_at = v_now,
      user_id = NULL
    WHERE id = ANY(v_entry_ids);
  END IF;
  RETURN OLD;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "ab_cancel_user_lottery_entries_before_delete" ON "public"."users";--> statement-breakpoint
CREATE TRIGGER "ab_cancel_user_lottery_entries_before_delete"
BEFORE DELETE ON "public"."users"
FOR EACH ROW
EXECUTE FUNCTION "public"."cancel_user_lottery_entries_before_delete"();
