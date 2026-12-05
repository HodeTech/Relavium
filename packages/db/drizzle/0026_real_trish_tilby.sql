CREATE TABLE `session_active_context` (
	`session_id` text NOT NULL,
	`kind` text NOT NULL,
	`rel_path` text NOT NULL,
	`root_key` text NOT NULL,
	`sha256` text NOT NULL,
	`real_digest` text NOT NULL,
	`state` text NOT NULL,
	`activated_seq` integer NOT NULL,
	`activated_ordinal` integer NOT NULL,
	PRIMARY KEY(`session_id`, `kind`, `rel_path`),
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_active_context_kind" CHECK("session_active_context"."kind" in ('skill', 'rule', 'nested_instruction')),
	CONSTRAINT "session_active_context_state" CHECK("session_active_context"."state" = 'active' or ("session_active_context"."state" = 'suppressed' and "session_active_context"."kind" = 'rule')),
	CONSTRAINT "session_active_context_path" CHECK(length("session_active_context"."rel_path") between 1 and 1024),
	CONSTRAINT "session_active_context_root" CHECK(length("session_active_context"."root_key") = 64 and "session_active_context"."root_key" not glob '*[^0-9a-f]*'),
	CONSTRAINT "session_active_context_hash" CHECK(length("session_active_context"."sha256") = 64 and "session_active_context"."sha256" not glob '*[^0-9a-f]*'),
	CONSTRAINT "session_active_context_route" CHECK(length("session_active_context"."real_digest") = 64 and "session_active_context"."real_digest" not glob '*[^0-9a-f]*'),
	CONSTRAINT "session_active_context_seq" CHECK(typeof("session_active_context"."activated_seq") = 'integer' and "session_active_context"."activated_seq" between 0 and 9007199254740991),
	CONSTRAINT "session_active_context_ordinal" CHECK(typeof("session_active_context"."activated_ordinal") = 'integer' and "session_active_context"."activated_ordinal" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE INDEX `idx_session_active_context_order` ON `session_active_context` (`session_id`,`activated_seq`,`activated_ordinal`);