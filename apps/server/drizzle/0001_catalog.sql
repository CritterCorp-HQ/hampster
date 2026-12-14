-- Trigram search over editions.search_text (typo-tolerant search, HAM-1). pg_trgm is a trusted
-- extension: the database owner may create it without superuser rights.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TABLE "collection_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "copies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"edition_id" uuid NOT NULL,
	"condition" text,
	"acquired_on" date,
	"purchase_price" bigint,
	"purchase_currency" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "edition_covers" (
	"edition_id" uuid PRIMARY KEY NOT NULL,
	"image" "bytea" NOT NULL,
	"thumbnail" "bytea" NOT NULL,
	"hash" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "editions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" text NOT NULL,
	"format" text,
	"title" text NOT NULL,
	"subtitle" text,
	"creators" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"year" integer,
	"publisher" text,
	"language" text,
	"barcode" text,
	"note" text,
	"sort_title" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"title_sort_key" text NOT NULL,
	"creator_sort_key" text DEFAULT '' NOT NULL,
	"search_text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "collection_settings" ADD CONSTRAINT "collection_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copies" ADD CONSTRAINT "copies_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edition_covers" ADD CONSTRAINT "edition_covers_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editions" ADD CONSTRAINT "editions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "copies_edition_id_index" ON "copies" USING btree ("edition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "editions_barcode_per_workspace" ON "editions" USING btree ("workspace_id","barcode") WHERE "editions"."barcode" is not null;--> statement-breakpoint
CREATE INDEX "editions_workspace_id_title_sort_key_index" ON "editions" USING btree ("workspace_id","title_sort_key");--> statement-breakpoint
CREATE INDEX "editions_workspace_id_creator_sort_key_index" ON "editions" USING btree ("workspace_id","creator_sort_key");--> statement-breakpoint
CREATE INDEX "editions_workspace_id_created_at_index" ON "editions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "editions_workspace_id_type_format_index" ON "editions" USING btree ("workspace_id","type","format");--> statement-breakpoint
CREATE INDEX "editions_search_text_trgm" ON "editions" USING gin ("search_text" gin_trgm_ops);