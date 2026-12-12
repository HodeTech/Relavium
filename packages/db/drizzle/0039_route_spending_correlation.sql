ALTER TABLE `route_spend_attempts` ADD `usage_sha256` text;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_route_spend_usage` ON `route_spend_attempts` (`owner_scope_sha256`,`usage_sha256`);