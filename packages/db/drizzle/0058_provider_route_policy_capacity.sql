CREATE TABLE `__new_provider_route_approvals` (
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
	CONSTRAINT "provider_route_approvals_revision" CHECK("revision" > 0 AND "draft_revision" > 0),
	CONSTRAINT "provider_route_approvals_digests" CHECK(length("definition_sha256") = 64 AND length("route_key") = 64),
	CONSTRAINT "provider_route_approvals_authority_bytes" CHECK(length(CAST("authority_json" AS BLOB)) <= 4096)
);
--> statement-breakpoint
INSERT INTO `__new_provider_route_approvals`("provider_id", "route_id", "revision", "draft_revision", "definition_sha256", "route_key", "authority_json", "approved_at") SELECT "provider_id", "route_id", "revision", "draft_revision", "definition_sha256", "route_key", "authority_json", "approved_at" FROM `provider_route_approvals`;--> statement-breakpoint
-- The migrator runs in a transaction, so toggling foreign_keys would be ineffective.
-- Preserve pending mutations and every binding across the parent table rebuild.
CREATE TEMP TABLE saved_provider_bindings AS SELECT * FROM provider_route_bindings;--> statement-breakpoint
CREATE TEMP TABLE saved_provider_mutations AS SELECT * FROM provider_mutations;--> statement-breakpoint
-- Only detach children whose keys are in the snapshot. Any missing child must
-- keep its foreign key and block the parent drop so the transaction rolls back.
DELETE FROM provider_route_bindings
WHERE (provider_id, route_id, revision) IN (
	SELECT provider_id, route_id, revision FROM temp.saved_provider_bindings
);--> statement-breakpoint
DELETE FROM provider_mutations
WHERE id IN (SELECT id FROM temp.saved_provider_mutations);--> statement-breakpoint
DROP TABLE `provider_route_approvals`;--> statement-breakpoint
ALTER TABLE `__new_provider_route_approvals` RENAME TO `provider_route_approvals`;--> statement-breakpoint
INSERT INTO provider_route_bindings SELECT * FROM saved_provider_bindings;--> statement-breakpoint
INSERT INTO provider_mutations SELECT * FROM saved_provider_mutations;--> statement-breakpoint
DROP TABLE temp.saved_provider_bindings;--> statement-breakpoint
DROP TABLE temp.saved_provider_mutations;
