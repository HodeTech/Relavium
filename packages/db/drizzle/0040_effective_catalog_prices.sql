CREATE TABLE `catalog_price_admissions` (
	`channel` text NOT NULL,
	`deployment` text NOT NULL,
	`manifest_sha256` text NOT NULL,
	`route_key` text NOT NULL,
	`candidate_sha256` text NOT NULL,
	`first_seen_at` integer NOT NULL,
	`effective_from` integer NOT NULL,
	`effective_until` integer,
	`price_json` text NOT NULL,
	`baseline_json` text,
	`metered_built_in` integer NOT NULL,
	`bootstrap_qualified` integer NOT NULL,
	PRIMARY KEY(`channel`, `deployment`, `effective_from`),
	FOREIGN KEY (`channel`,`manifest_sha256`) REFERENCES `signed_catalog_receipts`(`channel`,`sha256`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `catalog_price_history` (
	`channel` text NOT NULL,
	`deployment` text NOT NULL,
	`route_key` text NOT NULL,
	`price_sha256` text NOT NULL,
	`last_effective_at` integer NOT NULL,
	`price_json` text NOT NULL,
	PRIMARY KEY(`channel`, `deployment`, `route_key`, `price_sha256`)
);
--> statement-breakpoint
CREATE INDEX `idx_catalog_price_history_recent` ON `catalog_price_history` (`channel`,`deployment`,`route_key`,`last_effective_at`);