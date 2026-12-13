ALTER TABLE `route_spend_attempts` ADD `run_node_id` text;--> statement-breakpoint
ALTER TABLE `route_spend_attempts` ADD `session_cost_acknowledged_at` integer;--> statement-breakpoint
ALTER TABLE `route_unpriced_grants` ADD `owner_scope_sha256` text;--> statement-breakpoint
ALTER TABLE `route_unpriced_grants` ADD `run_node_id` text;--> statement-breakpoint
CREATE INDEX `idx_route_unpriced_owner` ON `route_unpriced_grants` (`owner_scope_sha256`);