ALTER TABLE "resale_listings" ALTER COLUMN "listed_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
DROP INDEX IF EXISTS "resale_listings_public_browse_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "resale_listings_public_recent_idx";--> statement-breakpoint
CREATE INDEX "resale_listings_public_browse_idx" ON "resale_listings" USING btree ("is_demo","currency" ASC,"ask_price_minor" ASC,"id" ASC) WHERE "resale_listings"."status" = 'listed';--> statement-breakpoint
CREATE INDEX "resale_listings_public_day_stand_idx" ON "resale_listings" USING btree ("is_demo","race_day_id","stand_id","currency" ASC,"ask_price_minor" ASC,"id" ASC) WHERE "resale_listings"."status" = 'listed';--> statement-breakpoint
CREATE INDEX "resale_listings_public_recent_idx" ON "resale_listings" USING btree ("is_demo","listed_at" DESC,"id" DESC) WHERE "resale_listings"."status" = 'listed';--> statement-breakpoint
CREATE INDEX "resale_listings_public_recent_currency_idx" ON "resale_listings" USING btree ("is_demo","currency","listed_at" DESC,"id" DESC) WHERE "resale_listings"."status" = 'listed';
