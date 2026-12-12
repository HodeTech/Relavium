CREATE TABLE `native_keychain_models` (
	`provider_id` text NOT NULL,
	`model_id` text NOT NULL,
	PRIMARY KEY(`provider_id`, `model_id`),
	FOREIGN KEY (`provider_id`) REFERENCES `native_keychain_discovery`(`provider_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `llm_providers` ADD `native_binding_pending` integer DEFAULT false NOT NULL;
--> statement-breakpoint
-- The local intent must commit before invoking the non-transactional OS backend.
CREATE TRIGGER native_binding_begin AFTER UPDATE OF native_binding_pending ON llm_providers
WHEN NEW.native_binding_pending = 1
BEGIN
  UPDATE native_keychain_discovery SET last_complete = last_started, checked_at = NULL
    WHERE provider_id = NEW.id;
  UPDATE model_catalog SET is_active = 0
    WHERE provider_id = NEW.id AND source = 'live' AND deleted_at IS NULL AND is_active = 1;
END;
--> statement-breakpoint
CREATE TRIGGER native_binding_finish AFTER UPDATE OF native_binding_revision ON llm_providers
WHEN NEW.native_binding_revision > OLD.native_binding_revision AND OLD.native_binding_pending = 1
BEGIN
  UPDATE llm_providers SET native_binding_pending = 0 WHERE id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER native_keychain_models_retire AFTER UPDATE OF checked_at ON native_keychain_discovery
WHEN NEW.checked_at IS NULL AND OLD.checked_at IS NOT NULL
BEGIN
  DELETE FROM native_keychain_models WHERE provider_id = NEW.provider_id;
END;
