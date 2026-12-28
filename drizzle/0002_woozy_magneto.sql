ALTER TYPE "public"."race_surface" ADD VALUE 'synthetic' BEFORE 'jump';--> statement-breakpoint
ALTER TABLE "venues" ALTER COLUMN "surface" SET DATA TYPE text USING "surface"::text;--> statement-breakpoint
DROP TYPE "public"."venue_surface";--> statement-breakpoint
CREATE TYPE "public"."venue_surface" AS ENUM('dirt', 'turf', 'synthetic');--> statement-breakpoint
ALTER TABLE "venues" ALTER COLUMN "surface" SET DATA TYPE "public"."venue_surface"[] USING CASE WHEN "surface" = 'both' THEN ARRAY['dirt', 'turf']::"public"."venue_surface"[] ELSE ARRAY["surface"]::"public"."venue_surface"[] END;--> statement-breakpoint
ALTER TABLE "horse_titles" ADD COLUMN "title_ja" text NOT NULL;--> statement-breakpoint
ALTER TABLE "horse_titles" ADD COLUMN "title_vi" text NOT NULL;--> statement-breakpoint
ALTER TABLE "horses" ADD COLUMN "record_as_of" date;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "summary_en" text NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "summary_ja" text NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "summary_vi" text NOT NULL;--> statement-breakpoint
CREATE INDEX "horse_jockeys_jockey_idx" ON "horse_jockeys" USING btree ("jockey_id");--> statement-breakpoint
CREATE INDEX "races_surface_idx" ON "races" USING btree ("surface");--> statement-breakpoint
CREATE INDEX "venue_event_horses_horse_idx" ON "venue_event_horses" USING btree ("horse_id");--> statement-breakpoint
CREATE INDEX "venues_country_idx" ON "venues" USING btree ("country");--> statement-breakpoint
ALTER TABLE "horses" ADD CONSTRAINT "horses_record_as_of_active" CHECK (NOT "horses"."active" OR "horses"."record_as_of" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_surface_non_empty" CHECK (cardinality("venues"."surface") > 0);