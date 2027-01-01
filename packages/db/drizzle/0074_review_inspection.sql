CREATE TABLE `session_review_links` (
	`session_id` text NOT NULL,
	`child_run_id` text PRIMARY KEY NOT NULL,
	`operation` text NOT NULL,
	`position` integer NOT NULL,
	`revision` integer NOT NULL,
	`assignment` integer NOT NULL,
	`attempt` integer NOT NULL,
	FOREIGN KEY (`session_id`,`child_run_id`) REFERENCES `session_children`(`session_id`,`child_run_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "review_link_bounds" CHECK(length("session_review_links"."operation")=36 and typeof("session_review_links"."position")='integer' and "session_review_links"."position" between 1 and 200 and
 typeof("session_review_links"."revision")='integer' and "session_review_links"."revision" between 1 and 201 and typeof("session_review_links"."assignment")='integer' and "session_review_links"."assignment" between 1 and 32 and
 typeof("session_review_links"."attempt")='integer' and "session_review_links"."attempt" between 1 and 201)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_review_attempt` ON `session_review_links` (`session_id`,`operation`,`attempt`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_review_version` ON `session_review_links` (`session_id`,`operation`,`position`,`revision`);--> statement-breakpoint
CREATE TABLE `session_review_owners` (
	`operation` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`project` text NOT NULL,
	`recipient` text NOT NULL,
	`digest` text NOT NULL,
	FOREIGN KEY (`session_id`,`operation`) REFERENCES `session_artifact_sets`(`session_id`,`operation`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "review_owner_hashes" CHECK(length("session_review_owners"."project")=64 and length("session_review_owners"."recipient")=64 and length("session_review_owners"."digest")=64)
);
--> statement-breakpoint
CREATE INDEX `idx_review_candidates` ON `session_review_owners` (`session_id`,`project`,`recipient`,`operation`);--> statement-breakpoint
CREATE TABLE `session_review_positions` (
	`session_id` text NOT NULL,
	`operation` text NOT NULL,
	`position` integer NOT NULL,
	`requirement` text,
	`allowance` integer NOT NULL,
	`pending` text,
	`digest` text NOT NULL,
	PRIMARY KEY(`operation`, `position`),
	FOREIGN KEY (`session_id`,`operation`) REFERENCES `session_artifact_sets`(`session_id`,`operation`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`,`pending`) REFERENCES `session_children`(`session_id`,`child_run_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "review_position_bounds" CHECK(typeof("session_review_positions"."position")='integer' and "session_review_positions"."position" between 1 and 200 and
 length("session_review_positions"."digest")=64 and typeof("session_review_positions"."allowance")='integer' and "session_review_positions"."allowance" between 1 and 262144 and
 (("session_review_positions"."requirement" is null and "session_review_positions"."pending" is null) or (typeof("session_review_positions"."requirement")='text' and length(cast("session_review_positions"."requirement" as blob)) between 1 and 262144)))
);
--> statement-breakpoint
CREATE INDEX `idx_review_pending` ON `session_review_positions` (`session_id`,`pending`);