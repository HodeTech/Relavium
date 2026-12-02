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