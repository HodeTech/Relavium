CREATE TABLE `approval_decisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session_id` text NOT NULL,
	`turn_index` integer NOT NULL,
	`created_at` integer NOT NULL,
	`action_class` text NOT NULL,
	`tool_label` text NOT NULL,
	`mode` text NOT NULL,
	`command_class` text,
	`scope` text NOT NULL,
	`answer` text NOT NULL,
	`denial_class` text,
	`latency_ms` integer,
	`reviewer` text,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "approval_decisions_turn_index" CHECK(typeof("approval_decisions"."turn_index") = 'integer' and "approval_decisions"."turn_index" between 0 and 9007199254740991),
	CONSTRAINT "approval_decisions_action_class" CHECK("approval_decisions"."action_class" in ('fs_write', 'process', 'egress', 'os')),
	CONSTRAINT "approval_decisions_mode" CHECK("approval_decisions"."mode" in ('ask', 'plan', 'accept-edits', 'auto')),
	CONSTRAINT "approval_decisions_command_class" CHECK("approval_decisions"."command_class" is null or ("approval_decisions"."action_class" = 'process' and "approval_decisions"."command_class" in ('C0', 'C1', 'F', 'C2', 'C3'))),
	CONSTRAINT "approval_decisions_scope" CHECK("approval_decisions"."scope" in ('once', 'session', 'kind', 'remember', 'tool_always', 'auto_pass', 'reviewer_pass')),
	CONSTRAINT "approval_decisions_answer" CHECK("approval_decisions"."answer" in ('approve', 'reject')),
	CONSTRAINT "approval_decisions_denial_class" CHECK(("approval_decisions"."answer" = 'approve' and "approval_decisions"."denial_class" is null) or ("approval_decisions"."answer" = 'reject' and "approval_decisions"."denial_class" is not null and "approval_decisions"."denial_class" in ('user', 'mode', 'unavailable'))),
	CONSTRAINT "approval_decisions_latency" CHECK("approval_decisions"."latency_ms" is null or (typeof("approval_decisions"."latency_ms") = 'integer' and "approval_decisions"."latency_ms" between 0 and 9007199254740991)),
	CONSTRAINT "approval_decisions_reviewer" CHECK("approval_decisions"."reviewer" is null or "approval_decisions"."reviewer" in ('approve', 'abstain', 'timeout', 'error', 'shadow_approve', 'shadow_abstain'))
);
--> statement-breakpoint
CREATE INDEX `idx_approval_decisions_session` ON `approval_decisions` (`session_id`,"id" desc);