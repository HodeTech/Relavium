CREATE TABLE `route_price_overrides` (
	`provider_uuid` text NOT NULL,
	`route_id` text NOT NULL,
	`model` text NOT NULL,
	`revision` integer NOT NULL,
	`route_key` text NOT NULL,
	`approval_revision` integer NOT NULL,
	`binding_revision` integer NOT NULL,
	`price_json` text,
	`sha256` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`provider_uuid`, `route_id`, `model`, `revision`),
	FOREIGN KEY (`provider_uuid`) REFERENCES `operator_provider_identities`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "route_price_override_revisions" CHECK("route_price_overrides"."revision" > 0 AND "route_price_overrides"."approval_revision" > 0 AND "route_price_overrides"."binding_revision" >= 0 AND length("route_price_overrides"."route_key") = 64 AND length("route_price_overrides"."sha256") = 64),
	CONSTRAINT "route_price_override_bytes" CHECK("route_price_overrides"."price_json" IS NULL OR length(CAST("route_price_overrides"."price_json" AS BLOB)) <= 65536)
);
--> statement-breakpoint
CREATE TABLE `route_spend_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_scope_sha256` text NOT NULL,
	`billing_scope_sha256` text NOT NULL,
	`provider` text NOT NULL,
	`route` text NOT NULL,
	`model` text NOT NULL,
	`unit` text NOT NULL,
	`scale` integer NOT NULL,
	`basis_sha256` text NOT NULL,
	`basis_json` text NOT NULL,
	`cap` integer,
	`reserved` integer NOT NULL,
	`realized` integer,
	`outcome_json` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`dispatch_at` integer,
	`finished_at` integer,
	CONSTRAINT "route_spend_hash_lengths" CHECK(length("route_spend_attempts"."owner_scope_sha256") = 64 AND length("route_spend_attempts"."billing_scope_sha256") = 64 AND length("route_spend_attempts"."basis_sha256") = 64),
	CONSTRAINT "route_spend_basis_bytes" CHECK(length(CAST("route_spend_attempts"."basis_json" AS BLOB)) <= 65536),
	CONSTRAINT "route_spend_outcome_bytes" CHECK("route_spend_attempts"."outcome_json" IS NULL OR length(CAST("route_spend_attempts"."outcome_json" AS BLOB)) <= 8192),
	CONSTRAINT "route_spend_amounts" CHECK("route_spend_attempts"."scale" BETWEEN 0 AND 8 AND "route_spend_attempts"."reserved" BETWEEN 0 AND 9007199254740991 AND
        ("route_spend_attempts"."cap" IS NULL OR "route_spend_attempts"."cap" BETWEEN 0 AND 9007199254740991) AND
        ("route_spend_attempts"."realized" IS NULL OR "route_spend_attempts"."realized" BETWEEN 0 AND 9007199254740991)),
	CONSTRAINT "route_spend_state" CHECK(("route_spend_attempts"."status" = 'reserved' AND "route_spend_attempts"."dispatch_at" IS NULL AND "route_spend_attempts"."realized" IS NULL AND "route_spend_attempts"."finished_at" IS NULL AND "route_spend_attempts"."outcome_json" IS NULL)
        OR ("route_spend_attempts"."status" = 'pending_dispatch' AND "route_spend_attempts"."dispatch_at" IS NOT NULL AND "route_spend_attempts"."realized" IS NULL AND "route_spend_attempts"."finished_at" IS NULL AND "route_spend_attempts"."outcome_json" IS NULL)
        OR ("route_spend_attempts"."status" = 'released' AND "route_spend_attempts"."realized" IS NULL AND "route_spend_attempts"."finished_at" IS NOT NULL AND "route_spend_attempts"."outcome_json" IS NOT NULL)
        OR ("route_spend_attempts"."status" = 'uncertain' AND "route_spend_attempts"."dispatch_at" IS NOT NULL AND "route_spend_attempts"."realized" IS NULL AND "route_spend_attempts"."finished_at" IS NOT NULL AND "route_spend_attempts"."outcome_json" IS NOT NULL)
        OR ("route_spend_attempts"."status" = 'settled' AND "route_spend_attempts"."dispatch_at" IS NOT NULL AND "route_spend_attempts"."realized" IS NOT NULL AND "route_spend_attempts"."finished_at" IS NOT NULL AND "route_spend_attempts"."outcome_json" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `idx_route_spend_cap` ON `route_spend_attempts` (`unit`,`billing_scope_sha256`,`status`);--> statement-breakpoint
CREATE INDEX `idx_route_spend_owner` ON `route_spend_attempts` (`owner_scope_sha256`,`created_at`,`id`);