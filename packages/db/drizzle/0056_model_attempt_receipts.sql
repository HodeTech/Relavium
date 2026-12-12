CREATE TABLE `session_model_attempts` (
	`session_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`producer_id` text NOT NULL,
	`selection_revision` integer NOT NULL,
	`slot` integer NOT NULL,
	`deployment` text NOT NULL,
	`model` text NOT NULL,
	`state` text NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`cost_microcents` integer,
	`priced` integer,
	PRIMARY KEY(`session_id`, `ordinal`),
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_model_attempt_outcome" CHECK("session_model_attempts"."state" in ('pending','not_invoked','official_refusal','incomplete','complete')
      AND ("session_model_attempts"."state" = 'complete') = ("session_model_attempts"."input_tokens" IS NOT NULL AND "session_model_attempts"."output_tokens" IS NOT NULL AND "session_model_attempts"."priced" IS NOT NULL AND "session_model_attempts"."cost_microcents" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `idx_model_diagnostic_recent` ON `model_diagnostics` (`started_at`,`id`);