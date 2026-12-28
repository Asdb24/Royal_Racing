ALTER TABLE "refunds" ADD COLUMN "key_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "dispatch_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "failure_confirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "previous_gateway_refs" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "used_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "refunds_previous_gateway_refs_gin_idx" ON "refunds" USING gin ("previous_gateway_refs");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_key_version_positive" CHECK ("refunds"."key_version" >= 1);--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_dispatch_count_non_negative" CHECK ("refunds"."dispatch_count" >= 0);