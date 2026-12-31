CREATE TABLE IF NOT EXISTS "filing_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"entity_id" text NOT NULL,
	"filing_key" text NOT NULL,
	"form" text,
	"filed" date,
	"values_json" jsonb,
	"reader_version" integer NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "filing_ledger_key_idx" ON "filing_ledger" USING btree ("source","entity_id","filing_key");
--> statement-breakpoint
DROP TABLE IF EXISTS "filing_files";
