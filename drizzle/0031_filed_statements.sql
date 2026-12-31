CREATE TABLE IF NOT EXISTS "filed_statements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"symbol" text NOT NULL,
	"source" text NOT NULL,
	"entity_id" text NOT NULL,
	"period_type" text NOT NULL,
	"period_end" date NOT NULL,
	"fiscal_year" integer,
	"currency" text NOT NULL,
	"origin" text NOT NULL,
	"values_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "filed_statements_period_type_check" CHECK ("filed_statements"."period_type" IN ('annual', 'quarterly'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "filed_statements_period_idx" ON "filed_statements" USING btree ("symbol","source","entity_id","period_type","period_end");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "filing_files" (
	"key" text PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"body" "bytea" NOT NULL,
	"retrieved_at" timestamp with time zone DEFAULT now() NOT NULL
);
