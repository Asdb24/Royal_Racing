CREATE TABLE "import_previews" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "import_previews_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"token" text NOT NULL,
	"actor_id" text NOT NULL,
	"dataset_type" text NOT NULL,
	"season" integer,
	"file_name" text NOT NULL,
	"original_filename" text NOT NULL,
	"content_hash" text NOT NULL,
	"csv_content" text,
	"db_state_hash" text NOT NULL,
	"retire_missing" boolean DEFAULT false NOT NULL,
	"overwrite_admin_edits" boolean DEFAULT false NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	CONSTRAINT "import_previews_token_unique" UNIQUE("token"),
	CONSTRAINT "import_previews_token_non_empty" CHECK (btrim("import_previews"."token") <> ''),
	CONSTRAINT "import_previews_dataset_type_non_empty" CHECK (btrim("import_previews"."dataset_type") <> ''),
	CONSTRAINT "import_previews_file_name_non_empty" CHECK (btrim("import_previews"."file_name") <> ''),
	CONSTRAINT "import_previews_content_hash_non_empty" CHECK (btrim("import_previews"."content_hash") <> ''),
	CONSTRAINT "import_previews_db_state_hash_non_empty" CHECK (btrim("import_previews"."db_state_hash") <> ''),
	CONSTRAINT "import_previews_expires_after_created" CHECK ("import_previews"."expires_at" > "import_previews"."created_at")
);
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "edited_by_admin_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "horses" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "horses" ADD COLUMN "edited_by_admin_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jockeys" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "jockeys" ADD COLUMN "edited_by_admin_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_events" ADD COLUMN "edited_by_admin_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "succeeded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "last_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "import_previews" ADD CONSTRAINT "import_previews_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_previews_actor_created_idx" ON "import_previews" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "import_previews_expires_idx" ON "import_previews" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "import_previews_consumed_idx" ON "import_previews" USING btree ("consumed_at");--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_version_positive" CHECK ("venues"."version" >= 1);--> statement-breakpoint
ALTER TABLE "horses" ADD CONSTRAINT "horses_version_positive" CHECK ("horses"."version" >= 1);--> statement-breakpoint
ALTER TABLE "jockeys" ADD CONSTRAINT "jockeys_version_positive" CHECK ("jockeys"."version" >= 1);--> statement-breakpoint
ALTER TABLE "venue_events" ADD CONSTRAINT "venue_events_version_positive" CHECK ("venue_events"."version" >= 1);--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_succeeded_requires_succeeded_at" CHECK ("refunds"."status" <> 'succeeded' OR "refunds"."succeeded_at" IS NOT NULL) NOT VALID;