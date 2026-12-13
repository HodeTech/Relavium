CREATE TABLE `native_keychain_discovery` (
	`provider_id` text PRIMARY KEY NOT NULL,
	`binding_revision` integer NOT NULL,
	`last_started` integer NOT NULL,
	`last_complete` integer NOT NULL,
	`checked_at` integer,
	FOREIGN KEY (`provider_id`) REFERENCES `llm_providers`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "native_keychain_discovery_order" CHECK("native_keychain_discovery"."binding_revision" BETWEEN 1 AND 9007199254740991 AND "native_keychain_discovery"."last_started" BETWEEN 1 AND 9007199254740991 AND "native_keychain_discovery"."last_complete" BETWEEN 0 AND "native_keychain_discovery"."last_started" AND ("native_keychain_discovery"."checked_at" IS NULL OR "native_keychain_discovery"."last_complete" > 0))
);

--> statement-breakpoint
-- A legacy inventory writer cannot stamp a newer binding or inherit current evidence.
CREATE TRIGGER native_keychain_inventory_insert AFTER INSERT ON model_catalog
WHEN NEW.source = 'live'
BEGIN
  UPDATE native_keychain_discovery SET checked_at = NULL WHERE provider_id = NEW.provider_id AND checked_at IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER native_keychain_inventory_update AFTER UPDATE OF provider_id, model_id, source, is_active, last_refreshed_at ON model_catalog
WHEN NEW.source = 'live'
BEGIN
  UPDATE native_keychain_discovery SET checked_at = NULL WHERE provider_id = NEW.provider_id AND checked_at IS NOT NULL;
END;
--> statement-breakpoint
-- Closing all allocated starts prevents a destination A → B → A from reviving a late A check.
CREATE TRIGGER native_keychain_inventory_retire AFTER UPDATE OF base_url, native_binding_revision ON llm_providers
WHEN OLD.base_url IS NOT NEW.base_url OR OLD.native_binding_revision IS NOT NEW.native_binding_revision
BEGIN
  UPDATE native_keychain_discovery SET last_complete = last_started, checked_at = NULL WHERE provider_id = NEW.id;
END;
