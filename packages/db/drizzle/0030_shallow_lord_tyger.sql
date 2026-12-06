CREATE TABLE `session_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`kind` text NOT NULL,
	`ref_id` text NOT NULL,
	`status` text NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_activity_kind_check" CHECK("session_activity"."kind" in ('worker', 'inline_workflow'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_session_activity_ref` ON `session_activity` (`session_id`,`kind`,`ref_id`);--> statement-breakpoint
CREATE INDEX `idx_session_activity_session` ON `session_activity` (`session_id`,"created_at" desc);