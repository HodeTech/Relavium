CREATE TABLE `session_title_usage` (
	`session_id` text NOT NULL,
	`purpose` text NOT NULL,
	`attempt_id` text NOT NULL,
	`invocation` text NOT NULL,
	`state` text NOT NULL,
	`revision` integer NOT NULL,
	`input` integer DEFAULT 0 NOT NULL,
	`output` integer DEFAULT 0 NOT NULL,
	`cost_microcents` integer DEFAULT 0 NOT NULL,
	`calls` integer DEFAULT 0 NOT NULL,
	`unknown` integer DEFAULT 0 NOT NULL,
	`started_at` text NOT NULL,
	`charged_at` text,
	PRIMARY KEY(`session_id`, `purpose`),
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_title_purpose" CHECK("session_title_usage"."purpose" in ('automatic','suggestion')),
	CONSTRAINT "session_title_state" CHECK("session_title_usage"."state" in ('pending','incomplete','closed','settled')),
	CONSTRAINT "session_title_bounds" CHECK("session_title_usage"."input" between 0 and 9007199254740991 and "session_title_usage"."output" between 0 and 9007199254740991 and "session_title_usage"."revision" between 0 and 9007199254740991 and "session_title_usage"."cost_microcents" between 0 and 9007199254740991 and "session_title_usage"."calls" between 0 and 9007199254740991 and "session_title_usage"."unknown" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE `title_activations` (
	`operator` text PRIMARY KEY NOT NULL,
	`activation` text NOT NULL,
	CONSTRAINT "title_activation_bound" CHECK(length("title_activations"."activation") between 1 and 32768)
);
--> statement-breakpoint
ALTER TABLE `session_names` ADD `title_generation` text;
--> statement-breakpoint
-- The new activation cannot be backfilled or changed on an existing owner.
CREATE TRIGGER title_generation_fixed BEFORE UPDATE OF title_generation ON session_names
WHEN OLD.title_generation IS NOT NEW.title_generation
BEGIN
  SELECT RAISE(ABORT, 'Title creation scope is fixed');
END;
--> statement-breakpoint
-- Purpose totals participate in the root accounting revision even at zero tariff.
CREATE TRIGGER session_title_usage_insert
AFTER INSERT ON session_title_usage
BEGIN
  UPDATE agent_sessions
  SET usage_mutation_revision = CASE
    WHEN usage_mutation_revision < 9007199254740991 THEN usage_mutation_revision + 1
    ELSE RAISE(ABORT, 'session_usage_revision_exhausted') END
  WHERE id = NEW.session_id;
END;
--> statement-breakpoint
CREATE TRIGGER session_title_usage_update
AFTER UPDATE ON session_title_usage
BEGIN
  UPDATE agent_sessions
  SET usage_mutation_revision = CASE
    WHEN usage_mutation_revision < 9007199254740991 THEN usage_mutation_revision + 1
    ELSE RAISE(ABORT, 'session_usage_revision_exhausted') END
  WHERE id = OLD.session_id;
  UPDATE agent_sessions
  SET usage_mutation_revision = CASE
    WHEN usage_mutation_revision < 9007199254740991 THEN usage_mutation_revision + 1
    ELSE RAISE(ABORT, 'session_usage_revision_exhausted') END
  WHERE id = NEW.session_id AND NEW.session_id IS NOT OLD.session_id;
END;
--> statement-breakpoint
CREATE TRIGGER session_title_usage_delete
AFTER DELETE ON session_title_usage
BEGIN
  UPDATE agent_sessions
  SET usage_mutation_revision = CASE
    WHEN usage_mutation_revision < 9007199254740991 THEN usage_mutation_revision + 1
    ELSE RAISE(ABORT, 'session_usage_revision_exhausted') END
  WHERE id = OLD.session_id;
END;
