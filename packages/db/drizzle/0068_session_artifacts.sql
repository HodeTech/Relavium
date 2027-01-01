CREATE TABLE `session_artifact_sets` (
	`session_id` text NOT NULL,
	`operation` text PRIMARY KEY NOT NULL,
	`reader` integer NOT NULL,
	`scope` text NOT NULL,
	`positions` integer NOT NULL,
	`admitted_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`digest` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_artifact_set_bounds" CHECK(length("session_artifact_sets"."operation") between 1 and 96 and
    length("session_artifact_sets"."scope") = 64 and length("session_artifact_sets"."digest") = 64 and
    typeof("session_artifact_sets"."reader") = 'integer' and "session_artifact_sets"."reader" >= 1 and
    typeof("session_artifact_sets"."positions") = 'integer' and "session_artifact_sets"."positions" between 1 and 200 and
    typeof("session_artifact_sets"."admitted_at") = 'integer' and typeof("session_artifact_sets"."expires_at") = 'integer' and
    "session_artifact_sets"."admitted_at" >= 0 and "session_artifact_sets"."admitted_at" < "session_artifact_sets"."expires_at" and
    "session_artifact_sets"."expires_at" - "session_artifact_sets"."admitted_at" <= 86400000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_artifacts_owner` ON `session_artifact_sets` (`session_id`,`operation`);--> statement-breakpoint
CREATE INDEX `idx_artifacts_expiry` ON `session_artifact_sets` (`expires_at`,`operation`);--> statement-breakpoint
CREATE TABLE `session_artifacts` (
	`session_id` text NOT NULL,
	`operation` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`child_run_id` text,
	`state` text NOT NULL,
	`payload` text,
	`digest` text NOT NULL,
	PRIMARY KEY(`operation`, `position`),
	FOREIGN KEY (`session_id`,`operation`) REFERENCES `session_artifact_sets`(`session_id`,`operation`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`,`child_run_id`) REFERENCES `session_children`(`session_id`,`child_run_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_artifact_bounds" CHECK(
    typeof("session_artifacts"."position") = 'integer' and "session_artifacts"."position" between 1 and 200 and
    typeof("session_artifacts"."revision") = 'integer' and "session_artifacts"."revision" between 0 and 201 and
    length("session_artifacts"."digest") = 64 and
    (("session_artifacts"."state" = 'unstarted' and "session_artifacts"."revision" = 0 and "session_artifacts"."child_run_id" is null and "session_artifacts"."payload" is null)
      or ("session_artifacts"."state" = 'pending' and "session_artifacts"."revision" > 0 and "session_artifacts"."child_run_id" is not null and "session_artifacts"."payload" is null)
      or ("session_artifacts"."state" = 'captured' and "session_artifacts"."revision" > 0 and "session_artifacts"."child_run_id" is not null and typeof("session_artifacts"."payload") = 'text' and length(cast("session_artifacts"."payload" as blob)) between 1 and 262144)
      or ("session_artifacts"."state" = 'withdrawn' and "session_artifacts"."payload" is null and "session_artifacts"."child_run_id" is null)))
);
--> statement-breakpoint
CREATE INDEX `idx_artifacts_child` ON `session_artifacts` (`session_id`,`child_run_id`);