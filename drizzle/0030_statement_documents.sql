CREATE TABLE IF NOT EXISTS "statement_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"symbol" text NOT NULL,
	"source" text NOT NULL,
	"document_key" text NOT NULL,
	"title" text NOT NULL,
	"url" text,
	"sha256" text NOT NULL,
	"period_end" date,
	"currency" text,
	"status" text NOT NULL,
	"statements_json" jsonb,
	"checks_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reader_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "statement_documents_status_check" CHECK ("statement_documents"."status" IN ('accepted', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "statement_documents_key_idx" ON "statement_documents" USING btree ("symbol","source","document_key");
