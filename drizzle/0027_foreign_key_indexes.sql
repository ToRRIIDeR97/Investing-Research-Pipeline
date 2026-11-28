-- Indexes for foreign keys that had none. Run-scoped and asset-scoped reads (the run page's polled
-- traces and sources, the home overview, an asset's runs and listings) and the FK checks on every delete of a
-- run, stage, task, source or claim scanned these tables whole. Reference tables (profiles, metric and
-- valuation definitions, legal entities, checklists) are left out: they are small and never deleted. Re-runnable.
CREATE INDEX IF NOT EXISTS "agent_output_staging_research_run_id_idx" ON "agent_output_staging" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_output_staging_stage_id_idx" ON "agent_output_staging" USING btree ("stage_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_output_staging_task_id_idx" ON "agent_output_staging" USING btree ("task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_traces_research_run_id_idx" ON "agent_traces" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_traces_task_id_idx" ON "agent_traces" USING btree ("task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_entities_asset_id_idx" ON "asset_entities" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_monitor_checks_research_run_id_idx" ON "asset_monitor_checks" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_profile_assignments_asset_id_idx" ON "asset_profile_assignments" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_profile_assignments_research_run_id_idx" ON "asset_profile_assignments" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "backtest_runs_asset_id_idx" ON "backtest_runs" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalysts_asset_id_idx" ON "catalysts" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalysts_research_run_id_idx" ON "catalysts" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "checklist_evaluations_research_run_id_idx" ON "checklist_evaluations" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evidence_claims_asset_id_idx" ON "evidence_claims" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evidence_links_source_location_id_idx" ON "evidence_links" USING btree ("source_location_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "exports_asset_id_idx" ON "exports" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "exports_research_run_id_idx" ON "exports" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "extracted_tables_document_parse_id_idx" ON "extracted_tables" USING btree ("document_parse_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "extracted_tables_source_document_id_idx" ON "extracted_tables" USING btree ("source_document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "instruments_asset_id_idx" ON "instruments" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "listings_instrument_id_idx" ON "listings" USING btree ("instrument_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "metric_observation_inputs_input_metric_observation_id_idx" ON "metric_observation_inputs" USING btree ("input_metric_observation_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "metric_observation_inputs_metric_observation_id_idx" ON "metric_observation_inputs" USING btree ("metric_observation_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "metric_observations_evidence_claim_id_idx" ON "metric_observations" USING btree ("evidence_claim_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "metric_observations_research_run_id_idx" ON "metric_observations" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "metric_observations_source_document_id_idx" ON "metric_observations" USING btree ("source_document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "metric_observations_supersedes_id_idx" ON "metric_observations" USING btree ("supersedes_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "model_budget_ledger_model_call_log_id_idx" ON "model_budget_ledger" USING btree ("model_call_log_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "model_budget_ledger_task_id_idx" ON "model_budget_ledger" USING btree ("task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "model_call_logs_stage_id_idx" ON "model_call_logs" USING btree ("stage_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "model_call_logs_task_id_idx" ON "model_call_logs" USING btree ("task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_blocks_notebook_id_idx" ON "note_blocks" USING btree ("notebook_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_blocks_parent_block_id_idx" ON "note_blocks" USING btree ("parent_block_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_links_note_block_id_idx" ON "note_links" USING btree ("note_block_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notebook_annotations_research_run_id_idx" ON "notebook_annotations" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notebook_journal_entries_research_run_id_idx" ON "notebook_journal_entries" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notebooks_asset_id_idx" ON "notebooks" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notebooks_research_run_id_idx" ON "notebooks" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "research_artifact_claim_links_evidence_claim_id_idx" ON "research_artifact_claim_links" USING btree ("evidence_claim_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "research_artifact_dependencies_depends_on_artifact_id_idx" ON "research_artifact_dependencies" USING btree ("depends_on_artifact_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "research_artifacts_asset_id_idx" ON "research_artifacts" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "research_artifacts_supersedes_artifact_id_idx" ON "research_artifacts" USING btree ("supersedes_artifact_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "research_assumption_claim_links_evidence_claim_id_idx" ON "research_assumption_claim_links" USING btree ("evidence_claim_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "research_assumptions_supersedes_assumption_id_idx" ON "research_assumptions" USING btree ("supersedes_assumption_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "research_run_sources_source_document_id_idx" ON "research_run_sources" USING btree ("source_document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "research_runs_asset_id_idx" ON "research_runs" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "research_tasks_stage_id_idx" ON "research_tasks" USING btree ("stage_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "review_decisions_asset_id_idx" ON "review_decisions" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "review_decisions_research_run_id_idx" ON "review_decisions" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "risks_asset_id_idx" ON "risks" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "risks_research_run_id_idx" ON "risks" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scenarios_asset_id_idx" ON "scenarios" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scenarios_research_run_id_idx" ON "scenarios" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scenarios_valuation_model_run_id_idx" ON "scenarios" USING btree ("valuation_model_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "source_document_relations_child_source_document_id_idx" ON "source_document_relations" USING btree ("child_source_document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "source_documents_asset_id_idx" ON "source_documents" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "source_documents_research_run_id_idx" ON "source_documents" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "source_gaps_asset_id_idx" ON "source_gaps" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "source_gaps_research_run_id_idx" ON "source_gaps" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "source_locations_document_parse_id_idx" ON "source_locations" USING btree ("document_parse_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "source_locations_extracted_table_id_idx" ON "source_locations" USING btree ("extracted_table_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "source_role_coverage_source_document_id_idx" ON "source_role_coverage" USING btree ("source_document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stage_validation_results_research_run_id_idx" ON "stage_validation_results" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stage_validation_results_stage_id_idx" ON "stage_validation_results" USING btree ("stage_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "strategy_combinations_backtest_run_id_idx" ON "strategy_combinations" USING btree ("backtest_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_dependencies_depends_on_task_id_idx" ON "task_dependencies" USING btree ("depends_on_task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_dependencies_task_id_idx" ON "task_dependencies" USING btree ("task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "theses_asset_id_idx" ON "theses" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "theses_research_run_id_idx" ON "theses" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "thesis_drivers_thesis_id_idx" ON "thesis_drivers" USING btree ("thesis_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "valuation_model_runs_asset_id_idx" ON "valuation_model_runs" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "valuation_signals_asset_id_idx" ON "valuation_signals" USING btree ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "valuation_signals_evidence_claim_id_idx" ON "valuation_signals" USING btree ("evidence_claim_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "valuation_signals_research_run_id_idx" ON "valuation_signals" USING btree ("research_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "valuation_signals_source_document_id_idx" ON "valuation_signals" USING btree ("source_document_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watchlist_items_asset_id_idx" ON "watchlist_items" USING btree ("asset_id");
