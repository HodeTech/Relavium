ALTER TABLE `llm_providers` ADD `native_binding_revision` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- A replacement writes the SAME account reference, possibly within one clock tick.
-- Count the publication itself, including pre-upgrade clients. Keep history and user prices.
CREATE TRIGGER llm_providers_native_binding_revision
AFTER UPDATE OF api_key_keychain_ref ON llm_providers
BEGIN
  SELECT CASE WHEN typeof(OLD.native_binding_revision) != 'integer'
    OR OLD.native_binding_revision NOT BETWEEN 0 AND 9007199254740990
    THEN RAISE(ABORT, 'Invalid native binding revision') END;
  UPDATE llm_providers SET native_binding_revision = OLD.native_binding_revision + 1
    WHERE id = NEW.id;
  UPDATE model_catalog SET is_active = 0, updated_at = NEW.updated_at
    WHERE provider_id = NEW.id AND source = 'live' AND deleted_at IS NULL AND is_active = 1;
END;
