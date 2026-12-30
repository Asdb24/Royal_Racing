CREATE TABLE "packages" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "slug" text NOT NULL UNIQUE,
  "venue_id" integer NOT NULL REFERENCES "venues"("id") ON DELETE RESTRICT,
  "name_en" text NOT NULL,
  "name_ja" text NOT NULL,
  "name_vi" text NOT NULL,
  "description_en" text NOT NULL DEFAULT '',
  "description_ja" text NOT NULL DEFAULT '',
  "description_vi" text NOT NULL DEFAULT '',
  "status" "package_status" NOT NULL DEFAULT 'draft',
  "discount_bps" integer NOT NULL DEFAULT 0,
  "version" integer NOT NULL DEFAULT 1,
  "is_demo" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "packages_slug_non_empty" CHECK (btrim("slug") <> ''),
  CONSTRAINT "packages_name_en_non_empty" CHECK (btrim("name_en") <> ''),
  CONSTRAINT "packages_name_ja_non_empty" CHECK (btrim("name_ja") <> ''),
  CONSTRAINT "packages_name_vi_non_empty" CHECK (btrim("name_vi") <> ''),
  CONSTRAINT "packages_discount_bps_range" CHECK ("discount_bps" BETWEEN 0 AND 5000),
  CONSTRAINT "packages_version_positive" CHECK ("version" >= 1),
  CONSTRAINT "packages_id_venue_unique" UNIQUE ("id", "venue_id")
);
--> statement-breakpoint
CREATE INDEX "packages_venue_idx" ON "packages" ("venue_id");
--> statement-breakpoint
CREATE INDEX "packages_status_created_idx" ON "packages" ("status", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "packages_demo_idx" ON "packages" ("id") WHERE "is_demo" = true;
--> statement-breakpoint
CREATE TABLE "package_race_days" (
  "package_id" integer NOT NULL,
  "race_day_id" integer NOT NULL,
  "venue_id" integer NOT NULL,
  "day_order" integer NOT NULL,
  CONSTRAINT "package_race_days_pk" PRIMARY KEY ("package_id", "race_day_id"),
  CONSTRAINT "package_race_days_order_positive" CHECK ("day_order" >= 1),
  CONSTRAINT "package_race_days_order_unique" UNIQUE ("package_id", "day_order"),
  CONSTRAINT "package_race_days_pkg_venue_fk" FOREIGN KEY ("package_id", "venue_id") REFERENCES "packages"("id", "venue_id") ON DELETE RESTRICT,
  CONSTRAINT "package_race_days_day_venue_fk" FOREIGN KEY ("race_day_id", "venue_id") REFERENCES "race_days"("id", "venue_id") ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE INDEX "package_race_days_day_idx" ON "package_race_days" ("race_day_id", "package_id");
--> statement-breakpoint
ALTER TABLE "orders"
  ADD COLUMN "package_id" integer REFERENCES "packages"("id") ON DELETE RESTRICT;
--> statement-breakpoint
CREATE INDEX "orders_package_idx" ON "orders" ("package_id") WHERE "package_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_package_lottery_exclusive" CHECK (NOT ("package_id" IS NOT NULL AND "lottery_entry_id" IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "tickets"
  ADD CONSTRAINT "tickets_order_item_day_seat_fk"
  FOREIGN KEY ("order_item_id", "race_day_id", "seat_id")
  REFERENCES "order_items"("id", "race_day_id", "seat_id")
  ON DELETE RESTRICT;
--> statement-breakpoint
CREATE TABLE "race_alerts" (
  "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "race_day_id" integer REFERENCES "race_days"("id") ON DELETE CASCADE,
  "race_series_id" integer REFERENCES "race_series"("id") ON DELETE CASCADE,
  "notify_on_sale" boolean NOT NULL DEFAULT true,
  "notify_date_confirmed" boolean NOT NULL DEFAULT true,
  "notify_time_changed" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "race_alerts_target_xor" CHECK ((("race_day_id" IS NOT NULL)::int + ("race_series_id" IS NOT NULL)::int) = 1),
  CONSTRAINT "race_alerts_any_flag" CHECK ("notify_on_sale" OR "notify_date_confirmed" OR "notify_time_changed")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "race_alerts_user_day_unique" ON "race_alerts" ("user_id", "race_day_id") WHERE "race_day_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "race_alerts_user_series_unique" ON "race_alerts" ("user_id", "race_series_id") WHERE "race_series_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "race_alerts_user_idx" ON "race_alerts" ("user_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "race_alerts_day_id_idx" ON "race_alerts" ("race_day_id", "id") WHERE "race_day_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "race_alerts_series_id_idx" ON "race_alerts" ("race_series_id", "id") WHERE "race_series_id" IS NOT NULL;
--> statement-breakpoint
INSERT INTO "settings" ("key", "value", "version", "updated_at")
VALUES ('max_alerts_per_user', '50'::jsonb, 1, now())
ON CONFLICT ("key") DO NOTHING;
