CREATE TABLE `provider_discovery_refreshes` (
	`provider_uuid` text NOT NULL,
	`route_id` text NOT NULL,
	`approval_revision` integer NOT NULL,
	`binding_revision` integer NOT NULL,
	`checked_at` integer NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`last_complete_at` integer,
	PRIMARY KEY(`provider_uuid`, `route_id`, `approval_revision`, `binding_revision`),
	FOREIGN KEY (`provider_uuid`) REFERENCES `operator_provider_identities`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "provider_discovery_refreshes_revisions" CHECK("provider_discovery_refreshes"."approval_revision" > 0 AND "provider_discovery_refreshes"."binding_revision" >= 0),
	CONSTRAINT "provider_discovery_refreshes_status" CHECK("provider_discovery_refreshes"."status" IN ('complete', 'partial', 'failed', 'unsupported'))
);
--> statement-breakpoint
CREATE TABLE `provider_model_observations` (
	`provider_uuid` text NOT NULL,
	`route_id` text NOT NULL,
	`approval_revision` integer NOT NULL,
	`binding_revision` integer NOT NULL,
	`model_id` text NOT NULL,
	`observation_json` text NOT NULL,
	PRIMARY KEY(`provider_uuid`, `route_id`, `approval_revision`, `binding_revision`, `model_id`),
	FOREIGN KEY (`provider_uuid`,`route_id`,`approval_revision`,`binding_revision`) REFERENCES `provider_discovery_refreshes`(`provider_uuid`,`route_id`,`approval_revision`,`binding_revision`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "provider_model_observations_bytes" CHECK(length(CAST("provider_model_observations"."observation_json" AS BLOB)) <= 4096)
);
