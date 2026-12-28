CREATE TABLE "audit_logs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"actor_id" text,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_logs_actor_id_non_empty" CHECK ("audit_logs"."actor_id" IS NULL OR btrim("audit_logs"."actor_id") <> ''),
	CONSTRAINT "audit_logs_action_non_empty" CHECK (btrim("audit_logs"."action") <> ''),
	CONSTRAINT "audit_logs_entity_non_empty" CHECK (btrim("audit_logs"."entity") <> ''),
	CONSTRAINT "audit_logs_entity_id_non_empty" CHECK (btrim("audit_logs"."entity_id") <> '')
);
--> statement-breakpoint
ALTER TABLE "race_days" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "race_days" ADD COLUMN "refund_policy" jsonb;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX "audit_logs_created_idx" ON "audit_logs" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_created_idx" ON "audit_logs" USING btree ("entity","created_at","id");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "race_days_status_on_date_idx" ON "race_days" USING btree ("status","on_date");--> statement-breakpoint
ALTER TABLE "race_days" ADD CONSTRAINT "race_days_version_positive" CHECK ("race_days"."version" >= 1);--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_version_positive" CHECK ("settings"."version" >= 1);