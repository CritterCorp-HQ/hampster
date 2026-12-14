ALTER TABLE "edition_snapshots" ADD COLUMN "release_ids" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "media_type" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "candidates" jsonb;