CREATE TYPE "public"."country" AS ENUM('US', 'JP');--> statement-breakpoint
CREATE TYPE "public"."currency" AS ENUM('USD', 'JPY');--> statement-breakpoint
CREATE TYPE "public"."date_status" AS ENUM('confirmed', 'tentative');--> statement-breakpoint
CREATE TYPE "public"."direction" AS ENUM('left', 'right', 'straight');--> statement-breakpoint
CREATE TYPE "public"."discipline" AS ENUM('gallop', 'harness', 'banei');--> statement-breakpoint
CREATE TYPE "public"."event_kind" AS ENUM('founding', 'record', 'victory', 'shock', 'building');--> statement-breakpoint
CREATE TYPE "public"."grade" AS ENUM('G1', 'G2', 'G3', 'L');--> statement-breakpoint
CREATE TYPE "public"."horse_sex" AS ENUM('horse', 'mare', 'gelding');--> statement-breakpoint
CREATE TYPE "public"."organiser" AS ENUM('JRA', 'NAR', 'US');--> statement-breakpoint
CREATE TYPE "public"."pending_grade" AS ENUM('G1', 'G2', 'G3');--> statement-breakpoint
CREATE TYPE "public"."race_day_status" AS ENUM('draft', 'on_sale', 'closed', 'finished', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."race_surface" AS ENUM('dirt', 'turf', 'jump');--> statement-breakpoint
CREATE TYPE "public"."silk_pattern" AS ENUM('chevron', 'hoop', 'diamond', 'spot');--> statement-breakpoint
CREATE TYPE "public"."source_group" AS ENUM('jra-graded', 'jra-listed', 'nar-dirt', 'us-graded', 'us-listed');--> statement-breakpoint
CREATE TYPE "public"."stand_code" AS ENUM('bend', 'main', 'finish', 'standing');--> statement-breakpoint
CREATE TYPE "public"."stand_kind" AS ENUM('reserved', 'general');--> statement-breakpoint
CREATE TYPE "public"."venue_status" AS ENUM('active', 'seasonal', 'suspended', 'closed');--> statement-breakpoint
CREATE TYPE "public"."venue_surface" AS ENUM('dirt', 'turf', 'both');--> statement-breakpoint
CREATE TABLE "horse_jockeys" (
	"horse_id" integer NOT NULL,
	"jockey_id" integer NOT NULL,
	CONSTRAINT "horse_jockeys_horse_id_jockey_id_pk" PRIMARY KEY("horse_id","jockey_id")
);
--> statement-breakpoint
CREATE TABLE "horse_titles" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "horse_titles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"horse_id" integer NOT NULL,
	"title_en" text NOT NULL,
	"year" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "horses" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "horses_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"name_ja" text,
	"country" "country" NOT NULL,
	"foaled_year" integer NOT NULL,
	"sex" "horse_sex" NOT NULL,
	"starts" integer NOT NULL,
	"wins" integer NOT NULL,
	"active" boolean NOT NULL,
	"legend" boolean NOT NULL,
	"silk_pattern" "silk_pattern" NOT NULL,
	"silk_color_a" text NOT NULL,
	"silk_color_b" text NOT NULL,
	"source_url" text NOT NULL,
	CONSTRAINT "horses_slug_unique" UNIQUE("slug"),
	CONSTRAINT "horses_source_url_http" CHECK ("horses"."source_url" ~ '^https?://'),
	CONSTRAINT "horses_record_valid" CHECK ("horses"."starts" >= 0 AND "horses"."wins" >= 0 AND "horses"."wins" <= "horses"."starts")
);
--> statement-breakpoint
CREATE TABLE "imports" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "imports_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"file" text NOT NULL,
	"added" integer NOT NULL,
	"changed" integer NOT NULL,
	"missing" integer NOT NULL,
	"ok" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jockeys" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "jockeys_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"name_ja" text,
	"country" "country" NOT NULL,
	"note_en" text NOT NULL,
	"note_ja" text NOT NULL,
	"note_vi" text NOT NULL,
	"source_url" text NOT NULL,
	CONSTRAINT "jockeys_slug_unique" UNIQUE("slug"),
	CONSTRAINT "jockeys_source_url_http" CHECK ("jockeys"."source_url" ~ '^https?://')
);
--> statement-breakpoint
CREATE TABLE "race_day_stands" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "race_day_stands_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"race_day_id" integer NOT NULL,
	"stand_id" integer NOT NULL,
	"price_minor" integer NOT NULL,
	"currency" "currency" NOT NULL,
	CONSTRAINT "race_day_stands_price_positive" CHECK ("race_day_stands"."price_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "race_days" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "race_days_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"slug" text NOT NULL,
	"venue_id" integer NOT NULL,
	"on_date" date NOT NULL,
	"first_race_at" timestamp with time zone NOT NULL,
	"time_estimated" boolean DEFAULT true NOT NULL,
	"status" "race_day_status" DEFAULT 'on_sale' NOT NULL,
	"date_status" date_status NOT NULL,
	CONSTRAINT "race_days_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "race_series" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "race_series_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"slug" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ja" text,
	CONSTRAINT "race_series_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "races" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "races_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"series_id" integer NOT NULL,
	"race_day_id" integer NOT NULL,
	"season" integer NOT NULL,
	"starts_at" timestamp with time zone,
	"grade" "grade" NOT NULL,
	"obstacle" boolean DEFAULT false NOT NULL,
	"distance_m" integer NOT NULL,
	"surface" "race_surface" NOT NULL,
	"pending_grade" "pending_grade",
	"source_group" "source_group" NOT NULL,
	"source_url" text NOT NULL,
	CONSTRAINT "races_source_url_http" CHECK ("races"."source_url" ~ '^https?://'),
	CONSTRAINT "races_distance_positive" CHECK ("races"."distance_m" > 0)
);
--> statement-breakpoint
CREATE TABLE "stands" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "stands_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"venue_id" integer NOT NULL,
	"code" "stand_code" NOT NULL,
	"kind" "stand_kind" NOT NULL,
	"capacity" integer NOT NULL,
	"covered" boolean DEFAULT false NOT NULL,
	"track_view" text NOT NULL,
	CONSTRAINT "stands_capacity_positive" CHECK ("stands"."capacity" > 0)
);
--> statement-breakpoint
CREATE TABLE "venue_event_horses" (
	"event_id" integer NOT NULL,
	"horse_id" integer NOT NULL,
	CONSTRAINT "venue_event_horses_event_id_horse_id_pk" PRIMARY KEY("event_id","horse_id")
);
--> statement-breakpoint
CREATE TABLE "venue_events" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "venue_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"venue_id" integer NOT NULL,
	"year" integer NOT NULL,
	"on_date" date,
	"kind" "event_kind" NOT NULL,
	"title_en" text NOT NULL,
	"title_ja" text NOT NULL,
	"title_vi" text NOT NULL,
	"body_en" text NOT NULL,
	"body_ja" text NOT NULL,
	"body_vi" text NOT NULL,
	"featured" boolean DEFAULT false NOT NULL,
	"source_url" text NOT NULL,
	CONSTRAINT "venue_events_source_url_http" CHECK ("venue_events"."source_url" ~ '^https?://')
);
--> statement-breakpoint
CREATE TABLE "venues" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "venues_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"slug" text NOT NULL,
	"name_en" text NOT NULL,
	"name_ja" text,
	"country" "country" NOT NULL,
	"region" text NOT NULL,
	"timezone" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"surface" "venue_surface" NOT NULL,
	"direction" "direction" NOT NULL,
	"discipline" "discipline" NOT NULL,
	"organiser" "organiser" NOT NULL,
	"status" "venue_status" NOT NULL,
	"circumference_m" integer,
	"source_url" text NOT NULL,
	CONSTRAINT "venues_slug_unique" UNIQUE("slug"),
	CONSTRAINT "venues_source_url_http" CHECK ("venues"."source_url" ~ '^https?://'),
	CONSTRAINT "venues_circumference_positive" CHECK ("venues"."circumference_m" IS NULL OR "venues"."circumference_m" > 0)
);
--> statement-breakpoint
ALTER TABLE "horse_jockeys" ADD CONSTRAINT "horse_jockeys_horse_id_horses_id_fk" FOREIGN KEY ("horse_id") REFERENCES "public"."horses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "horse_jockeys" ADD CONSTRAINT "horse_jockeys_jockey_id_jockeys_id_fk" FOREIGN KEY ("jockey_id") REFERENCES "public"."jockeys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "horse_titles" ADD CONSTRAINT "horse_titles_horse_id_horses_id_fk" FOREIGN KEY ("horse_id") REFERENCES "public"."horses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_day_stands" ADD CONSTRAINT "race_day_stands_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_day_stands" ADD CONSTRAINT "race_day_stands_stand_id_stands_id_fk" FOREIGN KEY ("stand_id") REFERENCES "public"."stands"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "race_days" ADD CONSTRAINT "race_days_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "races" ADD CONSTRAINT "races_series_id_race_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."race_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "races" ADD CONSTRAINT "races_race_day_id_race_days_id_fk" FOREIGN KEY ("race_day_id") REFERENCES "public"."race_days"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stands" ADD CONSTRAINT "stands_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_horses" ADD CONSTRAINT "venue_event_horses_event_id_venue_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."venue_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_horses" ADD CONSTRAINT "venue_event_horses_horse_id_horses_id_fk" FOREIGN KEY ("horse_id") REFERENCES "public"."horses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_events" ADD CONSTRAINT "venue_events_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "horse_titles_horse_title_year_unique" ON "horse_titles" USING btree ("horse_id","title_en","year");--> statement-breakpoint
CREATE INDEX "horse_titles_horse_idx" ON "horse_titles" USING btree ("horse_id");--> statement-breakpoint
CREATE UNIQUE INDEX "race_day_stands_day_stand_unique" ON "race_day_stands" USING btree ("race_day_id","stand_id");--> statement-breakpoint
CREATE INDEX "race_day_stands_day_idx" ON "race_day_stands" USING btree ("race_day_id");--> statement-breakpoint
CREATE UNIQUE INDEX "race_days_venue_date_unique" ON "race_days" USING btree ("venue_id","on_date");--> statement-breakpoint
CREATE INDEX "race_days_on_date_idx" ON "race_days" USING btree ("on_date");--> statement-breakpoint
CREATE INDEX "race_days_venue_idx" ON "race_days" USING btree ("venue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "races_series_season_unique" ON "races" USING btree ("series_id","season");--> statement-breakpoint
CREATE INDEX "races_race_day_idx" ON "races" USING btree ("race_day_id");--> statement-breakpoint
CREATE INDEX "races_season_source_group_idx" ON "races" USING btree ("season","source_group");--> statement-breakpoint
CREATE INDEX "races_season_grade_idx" ON "races" USING btree ("season","grade");--> statement-breakpoint
CREATE UNIQUE INDEX "stands_venue_code_unique" ON "stands" USING btree ("venue_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_events_venue_year_title_unique" ON "venue_events" USING btree ("venue_id","year","title_en");--> statement-breakpoint
CREATE INDEX "venue_events_venue_year_idx" ON "venue_events" USING btree ("venue_id","year");