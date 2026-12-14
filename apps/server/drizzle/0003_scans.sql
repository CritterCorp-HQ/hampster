CREATE TABLE "scans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" text,
	"code" text NOT NULL,
	"condition" text,
	"acquired_on" date,
	"status" text DEFAULT 'waiting' NOT NULL,
	"edition_id" uuid,
	"copy_id" uuid,
	"created_edition" boolean DEFAULT false NOT NULL,
	"title" text,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_edition_id_editions_id_fk" FOREIGN KEY ("edition_id") REFERENCES "public"."editions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_copy_id_copies_id_fk" FOREIGN KEY ("copy_id") REFERENCES "public"."copies"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scans_workspace_id_status_index" ON "scans" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "scans_workspace_id_created_by_created_at_index" ON "scans" USING btree ("workspace_id","created_by","created_at");--> statement-breakpoint
CREATE INDEX "scans_status_created_at_index" ON "scans" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "scans_finished_at_index" ON "scans" USING btree ("finished_at");