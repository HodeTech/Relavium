CREATE TABLE `signed_catalog_heads` (
	`channel` text PRIMARY KEY NOT NULL,
	`key_set_version` integer NOT NULL,
	`key_set_sha256` text NOT NULL,
	`latest_sha256` text,
	`latest_verified_against_version` integer,
	`active_sha256` text,
	`pinned_sha256` text,
	`observed_at` integer NOT NULL,
	`last_full_check_at` integer,
	`etag` text,
	FOREIGN KEY (`channel`,`key_set_version`) REFERENCES `signed_catalog_key_sets`(`channel`,`version`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`channel`,`latest_sha256`) REFERENCES `signed_catalog_receipts`(`channel`,`sha256`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`channel`,`active_sha256`) REFERENCES `signed_catalog_receipts`(`channel`,`sha256`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`channel`,`pinned_sha256`) REFERENCES `signed_catalog_receipts`(`channel`,`sha256`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "signed_catalog_heads_channel" CHECK("signed_catalog_heads"."channel" IN ('stable', 'staging')),
	CONSTRAINT "signed_catalog_heads_trust" CHECK("signed_catalog_heads"."key_set_version" > 0 AND length("signed_catalog_heads"."key_set_sha256") = 64)
);
--> statement-breakpoint
CREATE TABLE `signed_catalog_key_sets` (
	`channel` text NOT NULL,
	`version` integer NOT NULL,
	`sha256` text NOT NULL,
	`envelope` text NOT NULL,
	PRIMARY KEY(`channel`, `version`),
	CONSTRAINT "signed_catalog_keys_channel" CHECK("signed_catalog_key_sets"."channel" IN ('stable', 'staging')),
	CONSTRAINT "signed_catalog_keys_version" CHECK("signed_catalog_key_sets"."version" > 0),
	CONSTRAINT "signed_catalog_keys_digest" CHECK(length("signed_catalog_key_sets"."sha256") = 64),
	CONSTRAINT "signed_catalog_keys_bytes" CHECK(length(CAST("signed_catalog_key_sets"."envelope" AS BLOB)) <= 65536)
);
--> statement-breakpoint
CREATE TABLE `signed_catalog_receipts` (
	`channel` text NOT NULL,
	`sha256` text NOT NULL,
	`epoch` integer NOT NULL,
	`sequence` integer NOT NULL,
	`signed_against_version` integer NOT NULL,
	`envelope` text NOT NULL,
	`bundle_sha256` text NOT NULL,
	`admitted_at` integer NOT NULL,
	`installed_at` integer,
	PRIMARY KEY(`channel`, `sha256`),
	CONSTRAINT "signed_catalog_receipts_channel" CHECK("signed_catalog_receipts"."channel" IN ('stable', 'staging')),
	CONSTRAINT "signed_catalog_receipts_identity" CHECK("signed_catalog_receipts"."epoch" > 0 AND "signed_catalog_receipts"."sequence" > 0 AND "signed_catalog_receipts"."signed_against_version" > 0),
	CONSTRAINT "signed_catalog_receipts_digest" CHECK(length("signed_catalog_receipts"."sha256") = 64 AND length("signed_catalog_receipts"."bundle_sha256") = 64),
	CONSTRAINT "signed_catalog_receipts_bytes" CHECK(length(CAST("signed_catalog_receipts"."envelope" AS BLOB)) <= 65536)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_signed_catalog_generation` ON `signed_catalog_receipts` (`channel`,`epoch`,`sequence`);