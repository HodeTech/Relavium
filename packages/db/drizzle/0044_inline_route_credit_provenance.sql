ALTER TABLE `route_spend_attempts` ADD `parent_session_scope_sha256` text;--> statement-breakpoint
CREATE INDEX `idx_route_spend_parent` ON `route_spend_attempts` (`parent_session_scope_sha256`);