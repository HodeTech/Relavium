CREATE TABLE `provider_absent_model_restrictions` (
	`provider_uuid` text NOT NULL,
	`route_id` text NOT NULL,
	`approval_revision` integer NOT NULL,
	`binding_revision` integer NOT NULL,
	`model_id` text NOT NULL,
	`observation_json` text NOT NULL,
	PRIMARY KEY(`provider_uuid`, `route_id`, `approval_revision`, `binding_revision`, `model_id`),
	FOREIGN KEY (`provider_uuid`,`route_id`,`approval_revision`,`binding_revision`) REFERENCES `provider_discovery_refreshes`(`provider_uuid`,`route_id`,`approval_revision`,`binding_revision`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "provider_absent_model_restrictions_bytes" CHECK(length(CAST("provider_absent_model_restrictions"."observation_json" AS BLOB)) <= 4096)
);
