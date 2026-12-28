ALTER TYPE "public"."source_group" ADD VALUE 'nar-local';--> statement-breakpoint
ALTER TYPE "public"."source_group" ADD VALUE 'banei';--> statement-breakpoint
ALTER TYPE "public"."source_group" ADD VALUE 'us-harness';--> statement-breakpoint
ALTER TABLE "races" ALTER COLUMN "grade" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "races" ADD COLUMN "local_grade" text;--> statement-breakpoint
ALTER TABLE "races" ADD COLUMN "discipline" "discipline" DEFAULT 'gallop' NOT NULL;--> statement-breakpoint
CREATE INDEX "races_discipline_idx" ON "races" USING btree ("discipline");--> statement-breakpoint
ALTER TABLE "races" ADD CONSTRAINT "races_local_grade_non_empty" CHECK ("races"."local_grade" IS NULL OR length(btrim("races"."local_grade")) > 0);