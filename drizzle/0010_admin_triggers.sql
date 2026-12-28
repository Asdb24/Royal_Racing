CREATE OR REPLACE FUNCTION "public"."forbid_audit_log_mutation"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP
    USING ERRCODE = '42501';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "audit_logs_forbid_update_delete"
BEFORE UPDATE OR DELETE ON "public"."audit_logs"
FOR EACH STATEMENT
EXECUTE FUNCTION "public"."forbid_audit_log_mutation"();--> statement-breakpoint
CREATE TRIGGER "audit_logs_forbid_truncate"
BEFORE TRUNCATE ON "public"."audit_logs"
FOR EACH STATEMENT
EXECUTE FUNCTION "public"."forbid_audit_log_mutation"();--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."prevent_last_admin_removal"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_remaining integer;
BEGIN
  IF OLD.role <> 'admin' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.role = 'admin' THEN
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
CREATE TRIGGER "zz_prevent_last_admin_removal"
AFTER DELETE OR UPDATE OF "role" ON "public"."users"
FOR EACH ROW
EXECUTE FUNCTION "public"."prevent_last_admin_removal"();
