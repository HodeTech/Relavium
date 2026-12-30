CREATE TABLE `session_child_invocations` (
	`session_id` text NOT NULL,
	`producer_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`child_run_id` text NOT NULL,
	`assignment` integer NOT NULL,
	PRIMARY KEY(`session_id`, `producer_id`, `ordinal`),
	FOREIGN KEY (`session_id`,`producer_id`,`ordinal`) REFERENCES `session_usage_invocations`(`session_id`,`producer_id`,`ordinal`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`,`child_run_id`) REFERENCES `session_children`(`session_id`,`child_run_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`child_run_id`,`assignment`) REFERENCES `session_child_usage`(`child_run_id`,`assignment`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_session_child_invocations_usage` ON `session_child_invocations` (`child_run_id`,`assignment`);--> statement-breakpoint
CREATE TABLE `session_child_usage` (
	`child_run_id` text NOT NULL,
	`assignment` integer NOT NULL,
	`input_tokens` integer DEFAULT 0 NOT NULL,
	`output_tokens` integer DEFAULT 0 NOT NULL,
	`cache_read_tokens` integer DEFAULT 0 NOT NULL,
	`cache_write_tokens` integer DEFAULT 0 NOT NULL,
	`cost_microcents` integer DEFAULT 0 NOT NULL,
	`calls` integer DEFAULT 0 NOT NULL,
	`unpriced_calls` integer DEFAULT 0 NOT NULL,
	`pending_invocations` integer DEFAULT 0 NOT NULL,
	`unknown_calls` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`child_run_id`, `assignment`),
	FOREIGN KEY (`child_run_id`) REFERENCES `session_children`(`child_run_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_child_usage_counts" CHECK(typeof("session_child_usage"."assignment") = 'integer' AND "session_child_usage"."assignment" BETWEEN 0 AND 9007199254740991 and "session_child_usage"."assignment" > 0
      and typeof("session_child_usage"."input_tokens") = 'integer' AND "session_child_usage"."input_tokens" BETWEEN 0 AND 9007199254740991 and typeof("session_child_usage"."output_tokens") = 'integer' AND "session_child_usage"."output_tokens" BETWEEN 0 AND 9007199254740991
      and typeof("session_child_usage"."cache_read_tokens") = 'integer' AND "session_child_usage"."cache_read_tokens" BETWEEN 0 AND 9007199254740991 and typeof("session_child_usage"."cache_write_tokens") = 'integer' AND "session_child_usage"."cache_write_tokens" BETWEEN 0 AND 9007199254740991
      and typeof("session_child_usage"."cost_microcents") = 'integer' AND "session_child_usage"."cost_microcents" BETWEEN 0 AND 9007199254740991 and typeof("session_child_usage"."calls") = 'integer' AND "session_child_usage"."calls" BETWEEN 0 AND 9007199254740991
      and typeof("session_child_usage"."unpriced_calls") = 'integer' AND "session_child_usage"."unpriced_calls" BETWEEN 0 AND 9007199254740991 and "session_child_usage"."unpriced_calls" <= "session_child_usage"."calls"
      and typeof("session_child_usage"."pending_invocations") = 'integer' AND "session_child_usage"."pending_invocations" BETWEEN 0 AND 9007199254740991 and typeof("session_child_usage"."unknown_calls") = 'integer' AND "session_child_usage"."unknown_calls" BETWEEN 0 AND 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE `session_children` (
	`session_id` text NOT NULL,
	`child_run_id` text PRIMARY KEY NOT NULL,
	`parent_child_run_id` text,
	`worker_id` text NOT NULL,
	`depth` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`,`parent_child_run_id`) REFERENCES `session_children`(`session_id`,`child_run_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "session_children_identity" CHECK(length("session_children"."child_run_id") between 1 and 256
      and length("session_children"."worker_id") between 1 and 256
      and "session_children"."child_run_id" <> "session_children"."session_id" and "session_children"."child_run_id" <> "session_children"."worker_id"
      and typeof("session_children"."depth") = 'integer'
      and (("session_children"."depth" = 1 and "session_children"."parent_child_run_id" is null) or
        ("session_children"."depth" between 2 and 3 and "session_children"."parent_child_run_id" is not null
          and "session_children"."child_run_id" <> "session_children"."parent_child_run_id")))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_session_children_ref` ON `session_children` (`session_id`,`worker_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_session_children_owner` ON `session_children` (`session_id`,`child_run_id`);--> statement-breakpoint
CREATE INDEX `idx_session_children_parent` ON `session_children` (`session_id`,`parent_child_run_id`,`child_run_id`);