CREATE TABLE `provider_route_approvals` (
	`provider_id` text NOT NULL,
	`route_id` text NOT NULL,
	`revision` integer NOT NULL,
	`draft_revision` integer NOT NULL,
	`definition_sha256` text NOT NULL,
	`route_key` text NOT NULL,
	`authority_json` text NOT NULL,
	`approved_at` integer NOT NULL,
	PRIMARY KEY(`provider_id`, `route_id`, `revision`),
	FOREIGN KEY (`provider_id`) REFERENCES `provider_definition_drafts`(`provider_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "provider_route_approvals_revision" CHECK("provider_route_approvals"."revision" > 0 AND "provider_route_approvals"."draft_revision" > 0),
	CONSTRAINT "provider_route_approvals_digests" CHECK(length("provider_route_approvals"."definition_sha256") = 64 AND length("provider_route_approvals"."route_key") = 64),
	CONSTRAINT "provider_route_approvals_authority_bytes" CHECK(length(CAST("provider_route_approvals"."authority_json" AS BLOB)) <= 1024)
);
