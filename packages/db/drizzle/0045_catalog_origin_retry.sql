CREATE TABLE `catalog_retry_windows` (
	`channel` text NOT NULL,
	`origin_sha256` text NOT NULL,
	`retry_at` integer NOT NULL,
	PRIMARY KEY(`channel`, `origin_sha256`)
);
