CREATE TABLE `chat_removals` (
	`session_id` text PRIMARY KEY NOT NULL,
	`operation_id` text NOT NULL,
	`working_dir` text NOT NULL,
	`removed_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chat_removals_identity" CHECK(length("chat_removals"."operation_id") > 0 and length("chat_removals"."working_dir") > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_chat_removals_scope` ON `chat_removals` (`working_dir`,"removed_at" desc,"session_id" desc);--> statement-breakpoint
CREATE TABLE `session_names` (
	`session_id` text PRIMARY KEY NOT NULL,
	`seed` text DEFAULT 'legacy' NOT NULL,
	`source` text DEFAULT 'none' NOT NULL,
	`value` text,
	`comparison` text,
	`clipped` integer DEFAULT 0 NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_names_seed" CHECK("session_names"."seed" in ('legacy','pending','fixed')),
	CONSTRAINT "session_names_origin" CHECK("session_names"."source" in ('none','local','model','user')),
	CONSTRAINT "session_names_revision" CHECK("session_names"."revision" between 0 and 9007199254740991),
	CONSTRAINT "session_names_clipped" CHECK("session_names"."clipped" = 0 or ("session_names"."clipped" = 1 and "session_names"."source" = 'local')),
	CONSTRAINT "session_names_value" CHECK(("session_names"."source" = 'none' and "session_names"."revision" = 0 and "session_names"."value" is null and "session_names"."comparison" is null) or
  ("session_names"."source" <> 'none' and "session_names"."revision" > 0 and "session_names"."value" is not null and length("session_names"."value") between 1 and 256 and "session_names"."comparison" is not null and length("session_names"."comparison") between 1 and 256))
);--> statement-breakpoint
-- Neither the absence of an earlier title nor a clipped prefix proves a
-- trusted source. Freeze the prior export choice. Never read transcripts.
INSERT INTO session_names (session_id) SELECT id FROM agent_sessions;--> statement-breakpoint
-- Stop an incompatible writer from clearing an already published choice.
CREATE TRIGGER session_seed_fixed BEFORE UPDATE OF title ON agent_sessions
WHEN NEW.title IS NOT OLD.title AND EXISTS (
  SELECT 1 FROM session_names WHERE session_id = OLD.id AND seed IN ('fixed', 'legacy')
)
BEGIN
  SELECT RAISE(ABORT, 'Session export identity is already fixed');
END;
