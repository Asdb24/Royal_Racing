ALTER TABLE "race_days" ADD COLUMN "edited_by_admin_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "check_ins_staff_id_idx" ON "check_ins" USING btree ("staff_id") WHERE "check_ins"."staff_id" IS NOT NULL;--> statement-breakpoint
UPDATE "race_days" rd
SET "edited_by_admin_at" = sub.max_created_at
FROM (
  SELECT a."entity_id", max(a."created_at") AS max_created_at
  FROM "audit_logs" a
  LEFT JOIN "users" u ON u."id" = a."actor_id"
  WHERE a."entity" = 'race_day'
    AND a."action" = 'race_day.schedule'
    AND (u."id" IS NULL OR u."is_demo" = false)
  GROUP BY a."entity_id"
) sub
WHERE rd."id"::text = sub.entity_id
  AND rd."edited_by_admin_at" IS NULL;
