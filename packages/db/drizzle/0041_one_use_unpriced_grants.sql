CREATE TABLE `route_unpriced_grants` (
	`grant_sha256` text PRIMARY KEY NOT NULL,
	`invocation_id` text NOT NULL,
	`route_key` text NOT NULL,
	`provider` text NOT NULL,
	`route` text NOT NULL,
	`model` text NOT NULL,
	`max_input_tokens` integer NOT NULL,
	`max_output_tokens` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`claimed_at` integer NOT NULL,
	`status` text NOT NULL,
	CONSTRAINT "route_unpriced_grant_identity" CHECK(length("route_unpriced_grants"."grant_sha256") = 64 AND length("route_unpriced_grants"."route_key") = 64),
	CONSTRAINT "route_unpriced_grant_limits" CHECK("route_unpriced_grants"."max_input_tokens" BETWEEN 1 AND 32768 AND "route_unpriced_grants"."max_output_tokens" BETWEEN 1 AND 4096 AND "route_unpriced_grants"."expires_at" > "route_unpriced_grants"."claimed_at"),
	CONSTRAINT "route_unpriced_grant_status" CHECK("route_unpriced_grants"."status" IN ('claimed', 'released', 'uncertain'))
);
