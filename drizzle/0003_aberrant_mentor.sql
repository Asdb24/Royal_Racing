ALTER TYPE "public"."source_group" ADD VALUE 'nar-local';--> statement-breakpoint
ALTER TYPE "public"."source_group" ADD VALUE 'banei';--> statement-breakpoint
ALTER TYPE "public"."source_group" ADD VALUE 'us-harness';--> statement-breakpoint
ALTER TABLE "races" ALTER COLUMN "grade" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "races" ADD COLUMN "local_grade" text;--> statement-breakpoint
ALTER TABLE "races" ADD COLUMN "discipline" "discipline" DEFAULT 'gallop' NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "disciplines" "discipline"[];--> statement-breakpoint
UPDATE "venues" SET "disciplines" = ARRAY["discipline"]::"public"."discipline"[] WHERE "disciplines" IS NULL;--> statement-breakpoint
ALTER TABLE "venues" ALTER COLUMN "disciplines" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" DROP COLUMN "discipline";--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "discipline" "discipline" GENERATED ALWAYS AS ("disciplines"[1]) STORED NOT NULL;--> statement-breakpoint
CREATE INDEX "races_discipline_idx" ON "races" USING btree ("discipline");--> statement-breakpoint
ALTER TABLE "races" ADD CONSTRAINT "races_local_grade_non_empty" CHECK ("races"."local_grade" IS NULL OR length(btrim("races"."local_grade")) > 0);--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_disciplines_valid" CHECK (cardinality("venues"."disciplines") > 0 AND array_position("venues"."disciplines", NULL) IS NULL AND cardinality("venues"."disciplines") <= 3 AND (cardinality("venues"."disciplines") < 2 OR "venues"."disciplines"[1] <> "venues"."disciplines"[2]) AND (cardinality("venues"."disciplines") < 3 OR ("venues"."disciplines"[1] <> "venues"."disciplines"[3] AND "venues"."disciplines"[2] <> "venues"."disciplines"[3])));--> statement-breakpoint
CREATE TYPE "public"."date_rule" AS ENUM('first-sat-may', 'day-before-first-sat-may', 'offset-from-anchor');--> statement-breakpoint
ALTER TABLE "race_series" ADD COLUMN "featured_rank" integer;--> statement-breakpoint
ALTER TABLE "race_series" ADD COLUMN "date_rule" "date_rule";--> statement-breakpoint
ALTER TABLE "race_series" ADD COLUMN "anchor_series_id" integer;--> statement-breakpoint
ALTER TABLE "race_series" ADD COLUMN "source_url" text;--> statement-breakpoint
ALTER TABLE "race_series" ADD CONSTRAINT "race_series_anchor_series_id_race_series_id_fk" FOREIGN KEY ("anchor_series_id") REFERENCES "public"."race_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "race_series_featured_rank_unique" ON "race_series" USING btree ("featured_rank") WHERE "race_series"."featured_rank" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "race_series_anchor_idx" ON "race_series" USING btree ("anchor_series_id");--> statement-breakpoint
ALTER TABLE "race_series" ADD CONSTRAINT "race_series_featured_rank_positive" CHECK ("race_series"."featured_rank" IS NULL OR "race_series"."featured_rank" > 0);--> statement-breakpoint
ALTER TABLE "race_series" ADD CONSTRAINT "race_series_anchor_not_self" CHECK ("race_series"."anchor_series_id" IS NULL OR "race_series"."anchor_series_id" <> "race_series"."id");--> statement-breakpoint
ALTER TABLE "race_series" ADD CONSTRAINT "race_series_date_rule_anchor_consistent" CHECK (CASE WHEN "race_series"."date_rule" = 'offset-from-anchor' THEN "race_series"."anchor_series_id" IS NOT NULL ELSE "race_series"."anchor_series_id" IS NULL END);--> statement-breakpoint
ALTER TABLE "race_series" ADD CONSTRAINT "race_series_source_url_http" CHECK ("race_series"."source_url" IS NULL OR "race_series"."source_url" ~ '^https?://');
