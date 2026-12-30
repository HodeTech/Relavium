CREATE TABLE `private_run_custody` (
	`run_id` text PRIMARY KEY NOT NULL,
	`artifact_id` text NOT NULL,
	`owner_session_id` text NOT NULL,
	`source_digest` text NOT NULL,
	`invocation_digest` text NOT NULL,
	`entered_run_id` text,
	`retiring` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`entered_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "private_run_identity" CHECK("private_run_custody"."entered_run_id" IS NULL OR "private_run_custody"."entered_run_id" = "private_run_custody"."run_id"),
	CONSTRAINT "private_run_retiring" CHECK("private_run_custody"."retiring" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_private_run_artifact` ON `private_run_custody` (`artifact_id`);--> statement-breakpoint
CREATE INDEX `idx_private_run_owner` ON `private_run_custody` (`owner_session_id`,`run_id`);--> statement-breakpoint
CREATE INDEX `idx_private_run_entered` ON `private_run_custody` (`entered_run_id`);