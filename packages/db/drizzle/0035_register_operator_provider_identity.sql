CREATE TABLE `operator_provider_identities` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_slug` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`provider_slug`) REFERENCES `provider_definition_drafts`(`provider_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "operator_provider_identities_uuid_length" CHECK(length("operator_provider_identities"."id") = 36)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_operator_provider_identities_slug` ON `operator_provider_identities` (`provider_slug`);