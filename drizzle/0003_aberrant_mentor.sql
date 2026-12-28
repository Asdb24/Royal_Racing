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
ALTER TABLE "venues" ADD CONSTRAINT "venues_disciplines_valid" CHECK (cardinality("venues"."disciplines") > 0 AND array_position("venues"."disciplines", NULL) IS NULL AND cardinality("venues"."disciplines") <= 3 AND (cardinality("venues"."disciplines") < 2 OR "venues"."disciplines"[1] <> "venues"."disciplines"[2]) AND (cardinality("venues"."disciplines") < 3 OR ("venues"."disciplines"[1] <> "venues"."disciplines"[3] AND "venues"."disciplines"[2] <> "venues"."disciplines"[3])));