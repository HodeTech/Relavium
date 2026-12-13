ALTER TABLE `route_spend_attempts` ADD `view_scope_sha256` text;--> statement-breakpoint
ALTER TABLE `route_spend_attempts` ADD `view_route_key` text;--> statement-breakpoint
ALTER TABLE `route_spend_attempts` ADD `view_sha256` text;--> statement-breakpoint
ALTER TABLE `route_spend_attempts` ADD `view_session_turn` integer;--> statement-breakpoint
CREATE INDEX `idx_route_spend_view` ON `route_spend_attempts` (`view_scope_sha256`,`view_route_key`,`model`,`view_session_turn`,`created_at`);