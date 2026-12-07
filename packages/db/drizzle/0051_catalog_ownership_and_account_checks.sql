CREATE TABLE `signed_catalog_provider_ids` (
	`provider_id` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE `provider_discovery_refreshes` ADD `last_complete_finished_at` integer;--> statement-breakpoint
ALTER TABLE `signed_catalog_receipts` ADD `provider_scope_recorded` integer DEFAULT false NOT NULL;