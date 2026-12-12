CREATE TABLE `provider_mutations` (
	`id` text PRIMARY KEY NOT NULL,
	`provider_id` text NOT NULL,
	`route_id` text NOT NULL,
	`approval_revision` integer NOT NULL,
	`expected_binding_revision` integer,
	`owner_pid` integer NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`provider_id`,`route_id`,`approval_revision`) REFERENCES `provider_route_approvals`(`provider_id`,`route_id`,`revision`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "provider_mutations_owner" CHECK("provider_mutations"."owner_pid" > 0 and "provider_mutations"."approval_revision" > 0),
	CONSTRAINT "provider_mutations_state" CHECK("provider_mutations"."state" in ('writing', 'cleanup'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_provider_mutations_one_writer` ON `provider_mutations` (`provider_id`,`route_id`) WHERE "provider_mutations"."state" = 'writing';--> statement-breakpoint
CREATE INDEX `idx_provider_mutations_route` ON `provider_mutations` (`provider_id`,`route_id`,`state`,`created_at`);--> statement-breakpoint
CREATE TABLE `provider_route_bindings` (
	`provider_id` text NOT NULL,
	`route_id` text NOT NULL,
	`revision` integer NOT NULL,
	`approval_revision` integer NOT NULL,
	`source` text NOT NULL,
	`key_id` text,
	`created_at` integer NOT NULL,
	`retired_at` integer,
	`cleaned_at` integer,
	PRIMARY KEY(`provider_id`, `route_id`, `revision`),
	FOREIGN KEY (`provider_id`,`route_id`,`approval_revision`) REFERENCES `provider_route_approvals`(`provider_id`,`route_id`,`revision`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "provider_route_bindings_revisions" CHECK("provider_route_bindings"."revision" > 0 and "provider_route_bindings"."approval_revision" > 0),
	CONSTRAINT "provider_route_bindings_source" CHECK(("provider_route_bindings"."source" = 'keychain' and "provider_route_bindings"."key_id" is not null)
        or ("provider_route_bindings"."source" in ('environment', 'none') and "provider_route_bindings"."key_id" is null)),
	CONSTRAINT "provider_route_bindings_cleanup" CHECK("provider_route_bindings"."cleaned_at" is null or "provider_route_bindings"."retired_at" is not null)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_provider_route_bindings_key_id` ON `provider_route_bindings` (`key_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_provider_route_bindings_current` ON `provider_route_bindings` (`provider_id`,`route_id`) WHERE "provider_route_bindings"."retired_at" is null;