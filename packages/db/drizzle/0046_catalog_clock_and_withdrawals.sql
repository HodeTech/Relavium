CREATE TABLE `signed_catalog_withdrawals` (
	`channel` text NOT NULL,
	`epoch` integer NOT NULL,
	`kind` text NOT NULL,
	`identity` text NOT NULL,
	`reason` text NOT NULL,
	PRIMARY KEY(`channel`, `epoch`, `kind`, `identity`)
);
--> statement-breakpoint
ALTER TABLE `signed_catalog_heads` ADD `clock_wall_at` integer;--> statement-breakpoint
ALTER TABLE `signed_catalog_heads` ADD `clock_uptime_ms` integer;