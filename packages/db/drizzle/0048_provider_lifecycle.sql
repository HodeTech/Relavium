CREATE TABLE `operator_provider_lifecycle` (
	`provider_id` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`revision` integer NOT NULL,
	`changed_at` integer NOT NULL,
	FOREIGN KEY (`provider_id`) REFERENCES `provider_definition_drafts`(`provider_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "operator_provider_lifecycle_state" CHECK("operator_provider_lifecycle"."state" IN ('enabled', 'disabled', 'removed')),
	CONSTRAINT "operator_provider_lifecycle_revision" CHECK("operator_provider_lifecycle"."revision" > 0)
);
