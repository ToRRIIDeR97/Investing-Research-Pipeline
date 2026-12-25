CREATE TABLE IF NOT EXISTS "quick_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticker" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"steps_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"result_json" jsonb,
	"error" text,
	"cost_usd" numeric DEFAULT '0' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "quick_briefs_status_check" CHECK ("status" IN ('running', 'completed', 'failed'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quick_briefs_ticker_idx" ON "quick_briefs" USING btree ("ticker","started_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "quick_briefs_running_idx" ON "quick_briefs" USING btree ("ticker") WHERE "status" = 'running';
