CREATE TABLE `session_child_continuations` (
	`session_id` text NOT NULL,
	`previous_child_run_id` text PRIMARY KEY NOT NULL,
	`next_child_run_id` text NOT NULL,
	FOREIGN KEY (`session_id`,`previous_child_run_id`) REFERENCES `session_children`(`session_id`,`child_run_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`,`next_child_run_id`) REFERENCES `session_children`(`session_id`,`child_run_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_child_continuation_distinct" CHECK("session_child_continuations"."previous_child_run_id" <> "session_child_continuations"."next_child_run_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_child_continuation_next` ON `session_child_continuations` (`next_child_run_id`);