CREATE TYPE "public"."order_status" AS ENUM('pending', 'paid', 'expired', 'cancelled', 'partially_refunded', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."seat_claim_state" AS ENUM('held', 'sold');--> statement-breakpoint
CREATE TYPE "public"."seat_type" AS ENUM('standard', 'wheelchair', 'companion');--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "order_items_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"order_id" integer NOT NULL,
	"seat_id" integer NOT NULL,
	"stand_id" integer NOT NULL,
	"price_minor" integer NOT NULL,
	"currency" "currency" NOT NULL,
	CONSTRAINT "order_items_price_positive" CHECK ("order_items"."price_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "orders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"code" text NOT NULL,
	"user_id" text,
	"race_day_id" integer NOT NULL,
	"status" "order_status" NOT NULL,
	"currency" "currency" NOT NULL,
	"total_minor" integer NOT NULL,
	"locale" "locale" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"extensions" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_code_unique" UNIQUE("code"),
	CONSTRAINT "orders_code_format" CHECK ("orders"."code" ~ '^RR[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$'),
	CONSTRAINT "orders_pending_requires_user" CHECK ("orders"."status" <> 'pending' OR "orders"."user_id" IS NOT NULL),
	CONSTRAINT "orders_total_non_negative" CHECK ("orders"."total_minor" >= 0),
	CONSTRAINT "orders_extensions_non_negative" CHECK ("orders"."extensions" >= 0)
);
--> statement-breakpoint
CREATE TABLE "seat_claims" (
	"race_day_id" integer NOT NULL,
	"seat_id" integer NOT NULL,
	"user_id" text,
	"order_id" integer NOT NULL,
	"state" "seat_claim_state" NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "seat_claims_race_day_id_seat_id_pk" PRIMARY KEY("race_day_id","seat_id"),
	CONSTRAINT "seat_claims_held_expiry_consistency" CHECK (("seat_claims"."state" = 'held' AND "seat_claims"."expires_at" IS NOT NULL) OR ("seat_claims"."state" = 'sold' AND "seat_claims"."expires_at" IS NULL)),
	CONSTRAINT "seat_claims_held_requires_user" CHECK ("seat_claims"."state" <> 'held' OR "seat_claims"."user_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "seats" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "seats_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"stand_id" integer NOT NULL,
	"block" integer NOT NULL,
	"row" text NOT NULL,
	"number" integer NOT NULL,
	"type" "seat_type" DEFAULT 'standard' NOT NULL,
	CONSTRAINT "seats_block_valid" CHECK ("seats"."block" IN (1, 2, 3, 4)),
	CONSTRAINT "seats_number_positive" CHECK ("seats"."number" > 0)
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stands" DROP CONSTRAINT "stands_venue_id_venues_id_fk";
--> statement-breakpoint
ALTER TABLE "race_day_stands" DROP CONSTRAINT "race_day_stands_race_day_id_race_days_id_fk";
--> statement-breakpoint
ALTER TABLE "race_day_stands" DROP CONSTRAINT "race_day_stands_stand_id_stands_id_fk";
--> statement-breakpoint
ALTER TABLE "race_days" DROP CONSTRAINT "race_days_venue_id_venues_id_fk";
--> statement-breakpoint
ALTER TABLE "races" DROP CONSTRAINT "races_series_id_race_series_id_fk";
--> statement-breakpoint
ALTER TABLE "races" DROP CONSTRAINT "races_race_day_id_race_days_id_fk";
--> statement-breakpoint
ALTER TABLE "race_days" ALTER COLUMN "status" SET DEFAULT 'draft';--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_seat_id_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."seats"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_stand_id_stands_id_fk" FOREIGN KEY ("stand_id") REFERENCES "public"."stands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seat_claims" ADD CONSTRAINT "seat_claims_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seat_claims" ADD CONSTRAINT "seat_claims_seat_id_seats_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."seats"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seat_claims" ADD CONSTRAINT "seat_claims_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seat_claims" ADD CONSTRAINT "seat_claims_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seats" ADD CONSTRAINT "seats_stand_id_stands_id_fk" FOREIGN KEY ("stand_id") REFERENCES "public"."stands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_items_order_seat_unique" ON "order_items" USING btree ("order_id","seat_id");--> statement-breakpoint
CREATE INDEX "order_items_seat_idx" ON "order_items" USING btree ("seat_id");--> statement-breakpoint
CREATE INDEX "order_items_stand_idx" ON "order_items" USING btree ("stand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_user_pending_unique" ON "orders" USING btree ("user_id") WHERE "orders"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "orders_user_created_idx" ON "orders" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "orders_race_day_idx" ON "orders" USING btree ("race_day_id");--> statement-breakpoint
CREATE INDEX "seat_claims_order_idx" ON "seat_claims" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "seat_claims_user_day_idx" ON "seat_claims" USING btree ("user_id","race_day_id");--> statement-breakpoint
CREATE UNIQUE INDEX "seats_stand_row_number_unique" ON "seats" USING btree ("stand_id","row","number");--> statement-breakpoint
CREATE INDEX "seats_stand_idx" ON "seats" USING btree ("stand_id");--> statement-breakpoint
ALTER TABLE "stands" ADD CONSTRAINT "stands_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_day_stands" ADD CONSTRAINT "race_day_stands_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_day_stands" ADD CONSTRAINT "race_day_stands_stand_id_stands_id_fk" FOREIGN KEY ("stand_id") REFERENCES "public"."stands"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_days" ADD CONSTRAINT "race_days_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "races" ADD CONSTRAINT "races_series_id_race_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."race_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "races" ADD CONSTRAINT "races_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO "settings" ("key", "value") VALUES
	('hold_minutes', '10'::jsonb),
	('tickets_per_day', '6'::jsonb),
	('sales_close_minutes', '60'::jsonb),
	('hold_extensions', '2'::jsonb)
ON CONFLICT ("key") DO NOTHING;