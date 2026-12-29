ALTER TABLE "venues" DROP CONSTRAINT "venues_disciplines_valid";--> statement-breakpoint
ALTER TABLE "order_add_ons" DROP CONSTRAINT "order_add_ons_order_id_orders_id_fk";--> statement-breakpoint
ALTER TABLE "order_add_ons" DROP CONSTRAINT "order_add_ons_race_day_add_on_id_race_day_add_ons_id_fk";--> statement-breakpoint
DROP INDEX "outbox_pending_next_attempt_idx";--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_id_currency_unique" UNIQUE("id","currency");--> statement-breakpoint
ALTER TABLE "race_day_add_ons" ADD CONSTRAINT "race_day_add_ons_id_currency_unique" UNIQUE("id","currency");--> statement-breakpoint
ALTER TABLE "order_add_ons" ADD CONSTRAINT "order_add_ons_order_currency_fk" FOREIGN KEY ("order_id","currency") REFERENCES "public"."orders"("id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_add_ons" ADD CONSTRAINT "order_add_ons_race_day_add_on_currency_fk" FOREIGN KEY ("race_day_add_on_id","currency") REFERENCES "public"."race_day_add_ons"("id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "users_verified_admins_idx" ON "users" USING btree ("id") WHERE "users"."role" = 'admin' AND "users"."email_verified" = true;--> statement-breakpoint
CREATE INDEX "orders_race_day_status_idx" ON "orders" USING btree ("race_day_id","status");--> statement-breakpoint
CREATE INDEX "orders_pending_expires_idx" ON "orders" USING btree ("expires_at","id") WHERE "orders"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "invoices_original_id_idx" ON "invoices" USING btree ("original_id") WHERE "invoices"."original_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "outbox_dead_created_idx" ON "outbox" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "outbox"."done_at" IS NULL AND "outbox"."attempts" >= 8;--> statement-breakpoint
CREATE INDEX "outbox_pending_refund_id_idx" ON "outbox" USING btree (("payload"->>'refundId')) WHERE "outbox"."kind" = 'send_refund' AND "outbox"."done_at" IS NULL;--> statement-breakpoint
CREATE INDEX "outbox_pending_next_attempt_idx" ON "outbox" USING btree ("next_attempt_at","id") WHERE "outbox"."done_at" IS NULL AND "outbox"."attempts" < 8;--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_disciplines_valid" CHECK (array_ndims("venues"."disciplines") = 1 AND cardinality("venues"."disciplines") > 0 AND array_position("venues"."disciplines", NULL) IS NULL AND cardinality("venues"."disciplines") <= 3 AND (cardinality("venues"."disciplines") < 2 OR "venues"."disciplines"[1] <> "venues"."disciplines"[2]) AND (cardinality("venues"."disciplines") < 3 OR ("venues"."disciplines"[1] <> "venues"."disciplines"[3] AND "venues"."disciplines"[2] <> "venues"."disciplines"[3])));--> statement-breakpoint
UPDATE "races" r
SET "discipline" = v."discipline"
FROM "race_days" rd
JOIN "venues" v ON v."id" = rd."venue_id"
WHERE r."race_day_id" = rd."id"
  AND r."discipline" = 'gallop'
  AND NOT ('gallop' = ANY(v."disciplines"));--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."prevent_last_admin_removal"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_remaining integer;
BEGIN
  IF OLD.role <> 'admin' OR NOT OLD.email_verified THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.role = 'admin' AND NEW.email_verified THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(7281902);

  SELECT count(*)::int INTO v_remaining
  FROM "public"."users"
  WHERE role = 'admin' AND email_verified = true;

  IF v_remaining = 0 THEN
    RAISE EXCEPTION 'LAST_ADMIN: cannot remove or demote the last admin'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "zz_prevent_last_admin_removal" ON "public"."users";--> statement-breakpoint
CREATE TRIGGER "zz_prevent_last_admin_removal"
AFTER DELETE OR UPDATE OF "role", "email_verified" ON "public"."users"
FOR EACH ROW
EXECUTE FUNCTION "public"."prevent_last_admin_removal"();
