CREATE TABLE `history_archives` (
	`id` text PRIMARY KEY NOT NULL,
	`project_root` text NOT NULL,
	`archived_at` integer NOT NULL,
	`restored_at` integer,
	`session_count` integer NOT NULL,
	`run_count` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_history_archives_project` ON `history_archives` (`project_root`,"archived_at" desc,"id" desc) WHERE "history_archives"."restored_at" is null;--> statement-breakpoint
ALTER TABLE `agent_sessions` ADD `history_archive_id` text REFERENCES history_archives(id);--> statement-breakpoint
CREATE INDEX `idx_agent_sessions_history_archive` ON `agent_sessions` (`history_archive_id`) WHERE "agent_sessions"."history_archive_id" is not null;--> statement-breakpoint
ALTER TABLE `runs` ADD `history_archive_id` text REFERENCES history_archives(id);--> statement-breakpoint
CREATE INDEX `idx_runs_history_archive` ON `runs` (`history_archive_id`) WHERE "runs"."history_archive_id" is not null;
--> statement-breakpoint
DROP TRIGGER session_usage_owner_update;
--> statement-breakpoint
CREATE TRIGGER session_usage_owner_update
AFTER UPDATE OF id, agent_id, agent_slug, agent_snapshot, title, model_id, working_dir, git_ref, fs_scope_tier, status, context_json, total_input_tokens, total_output_tokens, total_cost_microcents, total_conservative_microcents, exported_workflow_path, deleted_at, history_archive_id, created_at, updated_at ON agent_sessions
BEGIN
  UPDATE agent_sessions
  SET usage_mutation_revision = CASE
    WHEN usage_mutation_revision < 9007199254740991 THEN usage_mutation_revision + 1
    ELSE RAISE(ABORT, 'session_usage_revision_exhausted') END
  WHERE id = NEW.id;
END;
