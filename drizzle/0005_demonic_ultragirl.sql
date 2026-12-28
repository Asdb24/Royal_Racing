ALTER TABLE "venues" DROP CONSTRAINT "venues_source_url_http";--> statement-breakpoint
ALTER TABLE "venues" DROP CONSTRAINT "venues_surface_non_empty";--> statement-breakpoint
ALTER TABLE "horses" DROP CONSTRAINT "horses_source_url_http";--> statement-breakpoint
ALTER TABLE "jockeys" DROP CONSTRAINT "jockeys_source_url_http";--> statement-breakpoint
ALTER TABLE "venue_events" DROP CONSTRAINT "venue_events_source_url_http";--> statement-breakpoint
ALTER TABLE "races" DROP CONSTRAINT "races_source_url_http";--> statement-breakpoint
ALTER TABLE "race_day_stands" DROP CONSTRAINT "race_day_stands_race_day_id_race_days_id_fk";
--> statement-breakpoint
ALTER TABLE "race_day_stands" DROP CONSTRAINT "race_day_stands_stand_id_stands_id_fk";
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "currency" "currency" GENERATED ALWAYS AS (CASE WHEN country = 'US' THEN 'USD'::currency ELSE 'JPY'::currency END) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "race_day_stands" ADD COLUMN "venue_id" integer;--> statement-breakpoint
UPDATE "race_day_stands" SET "venue_id" = "race_days"."venue_id" FROM "race_days" WHERE "race_days"."id" = "race_day_stands"."race_day_id";--> statement-breakpoint
ALTER TABLE "race_day_stands" ALTER COLUMN "venue_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "stands" ADD CONSTRAINT "stands_id_venue_unique" UNIQUE("id","venue_id");--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_id_currency_unique" UNIQUE("id","currency");--> statement-breakpoint
ALTER TABLE "race_days" ADD CONSTRAINT "race_days_id_venue_unique" UNIQUE("id","venue_id");--> statement-breakpoint
ALTER TABLE "race_day_stands" ADD CONSTRAINT "race_day_stands_race_day_venue_fk" FOREIGN KEY ("race_day_id","venue_id") REFERENCES "public"."race_days"("id","venue_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_day_stands" ADD CONSTRAINT "race_day_stands_stand_venue_fk" FOREIGN KEY ("stand_id","venue_id") REFERENCES "public"."stands"("id","venue_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_day_stands" ADD CONSTRAINT "race_day_stands_venue_currency_fk" FOREIGN KEY ("venue_id","currency") REFERENCES "public"."venues"("id","currency") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stands" ADD CONSTRAINT "stands_track_view_non_empty" CHECK (btrim("stands"."track_view") <> '');--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_lat_range" CHECK ("venues"."lat" >= -90 AND "venues"."lat" <= 90);--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_lng_range" CHECK ("venues"."lng" >= -180 AND "venues"."lng" <= 180);--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_text_non_empty" CHECK (btrim("venues"."slug") <> '' AND btrim("venues"."name_en") <> '' AND ("venues"."name_ja" IS NULL OR btrim("venues"."name_ja") <> '') AND btrim("venues"."region") <> '' AND btrim("venues"."timezone") <> '');--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_source_url_http" CHECK ("venues"."source_url" ~ '^https?://[^/\s]+\S*$');--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_surface_non_empty" CHECK (array_ndims("venues"."surface") = 1 AND array_lower("venues"."surface", 1) = 1 AND array_position("venues"."surface", NULL) IS NULL AND cardinality("venues"."surface") BETWEEN 1 AND 3 AND (cardinality("venues"."surface") < 2 OR "venues"."surface"[1] <> "venues"."surface"[2]) AND (cardinality("venues"."surface") < 3 OR ("venues"."surface"[1] <> "venues"."surface"[3] AND "venues"."surface"[2] <> "venues"."surface"[3])));--> statement-breakpoint
ALTER TABLE "horse_titles" ADD CONSTRAINT "horse_titles_text_non_empty" CHECK (btrim("horse_titles"."title_en") <> '' AND btrim("horse_titles"."title_ja") <> '' AND btrim("horse_titles"."title_vi") <> '');--> statement-breakpoint
ALTER TABLE "horses" ADD CONSTRAINT "horses_foaled_year_range" CHECK ("horses"."foaled_year" BETWEEN 1700 AND 2100);--> statement-breakpoint
ALTER TABLE "horses" ADD CONSTRAINT "horses_text_non_empty" CHECK (btrim("horses"."slug") <> '' AND btrim("horses"."name") <> '' AND ("horses"."name_ja" IS NULL OR btrim("horses"."name_ja") <> ''));--> statement-breakpoint
ALTER TABLE "horses" ADD CONSTRAINT "horses_silk_colors_hex" CHECK ("horses"."silk_color_a" ~ '^#[0-9A-Fa-f]{6}$' AND "horses"."silk_color_b" ~ '^#[0-9A-Fa-f]{6}$');--> statement-breakpoint
ALTER TABLE "horses" ADD CONSTRAINT "horses_source_url_http" CHECK ("horses"."source_url" ~ '^https?://[^/\s]+\S*$');--> statement-breakpoint
ALTER TABLE "jockeys" ADD CONSTRAINT "jockeys_text_non_empty" CHECK (btrim("jockeys"."slug") <> '' AND btrim("jockeys"."name") <> '' AND ("jockeys"."name_ja" IS NULL OR btrim("jockeys"."name_ja") <> '') AND btrim("jockeys"."note_en") <> '' AND btrim("jockeys"."note_ja") <> '' AND btrim("jockeys"."note_vi") <> '');--> statement-breakpoint
ALTER TABLE "jockeys" ADD CONSTRAINT "jockeys_source_url_http" CHECK ("jockeys"."source_url" ~ '^https?://[^/\s]+\S*$');--> statement-breakpoint
ALTER TABLE "venue_events" ADD CONSTRAINT "venue_events_year_range" CHECK ("venue_events"."year" BETWEEN 1700 AND 2100);--> statement-breakpoint
ALTER TABLE "venue_events" ADD CONSTRAINT "venue_events_date_year_match" CHECK ("venue_events"."on_date" IS NULL OR extract(year FROM "venue_events"."on_date")::int = "venue_events"."year");--> statement-breakpoint
ALTER TABLE "venue_events" ADD CONSTRAINT "venue_events_text_non_empty" CHECK (btrim("venue_events"."title_en") <> '' AND btrim("venue_events"."title_ja") <> '' AND btrim("venue_events"."title_vi") <> '' AND btrim("venue_events"."summary_en") <> '' AND btrim("venue_events"."summary_ja") <> '' AND btrim("venue_events"."summary_vi") <> '' AND btrim("venue_events"."body_en") <> '' AND btrim("venue_events"."body_ja") <> '' AND btrim("venue_events"."body_vi") <> '');--> statement-breakpoint
ALTER TABLE "venue_events" ADD CONSTRAINT "venue_events_source_url_http" CHECK ("venue_events"."source_url" ~ '^https?://[^/\s]+\S*$');--> statement-breakpoint
ALTER TABLE "race_days" ADD CONSTRAINT "race_days_slug_non_empty" CHECK (btrim("race_days"."slug") <> '');--> statement-breakpoint
ALTER TABLE "race_series" ADD CONSTRAINT "race_series_text_non_empty" CHECK (btrim("race_series"."slug") <> '' AND btrim("race_series"."name_en") <> '' AND ("race_series"."name_ja" IS NULL OR btrim("race_series"."name_ja") <> ''));--> statement-breakpoint
ALTER TABLE "races" ADD CONSTRAINT "races_obstacle_surface_consistency" CHECK ("races"."obstacle" = ("races"."surface" = 'jump'));--> statement-breakpoint
ALTER TABLE "races" ADD CONSTRAINT "races_source_url_http" CHECK ("races"."source_url" ~ '^https?://[^/\s]+\S*$');--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_counts_non_negative" CHECK ("imports"."added" >= 0 AND "imports"."changed" >= 0 AND "imports"."missing" >= 0);--> statement-breakpoint
ALTER TABLE "imports" ADD CONSTRAINT "imports_file_non_empty" CHECK (btrim("imports"."file") <> '');--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."release_user_holds_before_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_order_ids integer[] := ARRAY[]::integer[];
  v_order record;
  v_now timestamptz;
BEGIN
  FOR v_order IN
    SELECT id
    FROM "public"."orders"
    WHERE user_id = OLD.id AND status = 'pending'
    ORDER BY id
    FOR UPDATE
  LOOP
    v_order_ids := array_append(v_order_ids, v_order.id);
  END LOOP;

  IF cardinality(v_order_ids) = 0 THEN
    RETURN OLD;
  END IF;

  PERFORM id
  FROM "public"."seats"
  WHERE id IN (
    SELECT seat_id
    FROM "public"."order_items"
    WHERE order_id = ANY(v_order_ids)
  )
  ORDER BY id
  FOR NO KEY UPDATE;

  v_now := clock_timestamp();

  DELETE FROM "public"."seat_claims"
  WHERE order_id = ANY(v_order_ids) AND state = 'held';

  UPDATE "public"."orders"
  SET status = CASE
    WHEN expires_at <= v_now THEN 'expired'::"public"."order_status"
    ELSE 'cancelled'::"public"."order_status"
  END
  WHERE id = ANY(v_order_ids);

  RETURN OLD;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "aa_release_user_holds_before_delete"
BEFORE DELETE ON "public"."users"
FOR EACH ROW
EXECUTE FUNCTION "public"."release_user_holds_before_delete"();