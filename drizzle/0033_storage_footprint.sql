-- Packed task inputs: `npm run storage:pack` moves the inputs of finished runs' tasks here, one compressed row per run.
-- The migration itself moves nothing.
CREATE TABLE IF NOT EXISTS "task_input_packs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"research_run_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"raw_bytes" integer NOT NULL,
	"task_count" integer NOT NULL,
	"payload" "bytea" NOT NULL,
	CONSTRAINT "task_input_packs_research_run_id_research_runs_id_fk" FOREIGN KEY ("research_run_id") REFERENCES "public"."research_runs"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
ALTER TABLE "task_input_packs" ALTER COLUMN "payload" SET STORAGE EXTERNAL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_input_packs_research_run_id_idx" ON "task_input_packs" USING btree ("research_run_id");
--> statement-breakpoint
-- Each index below is the leading column of another index on the same table, named after it, which serves the same look-ups.
-- research_run_sources_run_document_unique
DROP INDEX IF EXISTS "research_run_sources_run_idx";
--> statement-breakpoint
-- analysis_sections_run_module_unique
DROP INDEX IF EXISTS "analysis_sections_run_idx";
--> statement-breakpoint
-- indicator_definitions_run_key_unique
DROP INDEX IF EXISTS "indicator_definitions_run_idx";
--> statement-breakpoint
-- strategy_combinations_run_key_unique
DROP INDEX IF EXISTS "strategy_combinations_run_idx";
--> statement-breakpoint
-- source_role_assignments_document_role_unique
DROP INDEX IF EXISTS "source_role_assignments_document_idx";
--> statement-breakpoint
-- source_role_coverage_run_role_artifact_unique
DROP INDEX IF EXISTS "source_role_coverage_run_idx";
--> statement-breakpoint
-- corporate_actions_instrument_type_ex_date_idx
DROP INDEX IF EXISTS "corporate_actions_instrument_idx";
