CREATE TYPE "public"."check_in_result" AS ENUM('admitted', 'already_used', 'wrong_day', 'invalid');--> statement-breakpoint
CREATE TABLE "check_ins" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "check_ins_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"ticket_id" integer,
	"race_day_id" integer NOT NULL,
	"staff_id" text,
	"gate" text NOT NULL,
	"result" "check_in_result" NOT NULL,
	"reason" text NOT NULL,
	"scan_id" text,
	"checked_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "check_ins_gate_non_empty" CHECK (btrim("check_ins"."gate") <> '' AND length("check_ins"."gate") <= 64),
	CONSTRAINT "check_ins_reason_non_empty" CHECK (btrim("check_ins"."reason") <> ''),
	CONSTRAINT "check_ins_admitted_requires_ticket" CHECK ("check_ins"."result" <> 'admitted' OR "check_ins"."ticket_id" IS NOT NULL),
	CONSTRAINT "check_ins_scan_id_non_empty" CHECK ("check_ins"."scan_id" IS NULL OR (btrim("check_ins"."scan_id") <> '' AND length("check_ins"."scan_id") <= 128))
);
--> statement-breakpoint
ALTER TABLE "race_days" ADD COLUMN "gate_open" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_staff_id_users_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "check_ins_ticket_admitted_unique" ON "check_ins" USING btree ("ticket_id") WHERE "check_ins"."result" = 'admitted' AND "check_ins"."ticket_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "check_ins_scan_id_unique" ON "check_ins" USING btree ("scan_id") WHERE "check_ins"."scan_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "check_ins_ticket_idx" ON "check_ins" USING btree ("ticket_id","checked_in_at");--> statement-breakpoint
CREATE INDEX "check_ins_race_day_result_idx" ON "check_ins" USING btree ("race_day_id","result");--> statement-breakpoint
CREATE INDEX "race_days_gate_open_idx" ON "race_days" USING btree ("gate_open","on_date") WHERE "race_days"."gate_open" = true;--> statement-breakpoint
CREATE INDEX "orders_created_id_idx" ON "orders" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "orders_status_created_id_idx" ON "orders" USING btree ("status","created_at","id");--> statement-breakpoint
CREATE INDEX "orders_race_day_created_id_idx" ON "orders" USING btree ("race_day_id","created_at","id");