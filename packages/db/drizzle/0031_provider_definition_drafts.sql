CREATE TABLE `provider_definition_drafts` (
	`provider_id` text PRIMARY KEY NOT NULL,
	`schema_version` integer NOT NULL,
	`revision` integer NOT NULL,
	`definition_json` text NOT NULL,
	`definition_sha256` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "provider_definition_drafts_schema_v1" CHECK("provider_definition_drafts"."schema_version" = 1),
	CONSTRAINT "provider_definition_drafts_revision" CHECK("provider_definition_drafts"."revision" > 0),
	CONSTRAINT "provider_definition_drafts_digest_length" CHECK(length("provider_definition_drafts"."definition_sha256") = 64)
);
