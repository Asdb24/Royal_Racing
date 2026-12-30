CREATE TYPE "public"."demo_kind" AS ENUM('customer', 'gate', 'admin');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "demo_kind" "demo_kind";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "demo_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "users_demo_expires_idx" ON "users" USING btree ("demo_expires_at") WHERE "users"."is_demo" = true AND "users"."demo_expires_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "orders_is_demo_idx" ON "orders" USING btree ("is_demo") WHERE "orders"."is_demo" = true;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_demo_consistency" CHECK (("users"."is_demo" = false AND "users"."demo_kind" IS NULL AND "users"."demo_expires_at" IS NULL) OR ("users"."is_demo" = true AND "users"."demo_kind" IS NOT NULL AND "users"."demo_expires_at" IS NOT NULL));--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."prevent_last_admin_removal"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_remaining integer;
BEGIN
  IF OLD.is_demo = true THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF OLD.role <> 'admin' OR NOT OLD.email_verified THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.role = 'admin' AND NEW.email_verified AND NOT NEW.is_demo THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(7281902);

  SELECT count(*)::int INTO v_remaining
  FROM "public"."users"
  WHERE role = 'admin' AND email_verified = true AND is_demo = false;

  IF v_remaining = 0 THEN
    RAISE EXCEPTION 'LAST_ADMIN: cannot remove or demote the last admin'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."prevent_invoice_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE'
    AND current_setting('royal.demo_reset', true) = 'on'
    AND EXISTS (
      SELECT 1 FROM "public"."orders" o
      WHERE o.id = OLD.order_id AND o.is_demo = true
    )
  THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'invoices table is immutable; % is not permitted', TG_OP;
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "zz_prevent_last_admin_removal" ON "public"."users";--> statement-breakpoint
CREATE TRIGGER "zz_prevent_last_admin_removal"
AFTER DELETE OR UPDATE OF "role", "email_verified", "is_demo" ON "public"."users"
FOR EACH ROW
EXECUTE FUNCTION "public"."prevent_last_admin_removal"();
