-- Only an ordered inventory replacement may change retained restrictions.
CREATE TRIGGER provider_absent_model_restrictions_admission_insert BEFORE INSERT ON provider_absent_model_restrictions
WHEN NOT EXISTS (
  SELECT 1 FROM provider_discovery_order
  WHERE provider_uuid = NEW.provider_uuid AND route_id = NEW.route_id
    AND approval_revision = NEW.approval_revision AND binding_revision = NEW.binding_revision
    AND committing_start IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'Ordered provider discovery requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER provider_absent_model_restrictions_admission_update BEFORE UPDATE ON provider_absent_model_restrictions
WHEN NOT EXISTS (
  SELECT 1 FROM provider_discovery_order
  WHERE provider_uuid = OLD.provider_uuid AND route_id = OLD.route_id
    AND approval_revision = OLD.approval_revision AND binding_revision = OLD.binding_revision
    AND committing_start IS NOT NULL
) OR NOT EXISTS (
  SELECT 1 FROM provider_discovery_order
  WHERE provider_uuid = NEW.provider_uuid AND route_id = NEW.route_id
    AND approval_revision = NEW.approval_revision AND binding_revision = NEW.binding_revision
    AND committing_start IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'Ordered provider discovery requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER provider_absent_model_restrictions_admission_delete BEFORE DELETE ON provider_absent_model_restrictions
WHEN NOT EXISTS (
  SELECT 1 FROM provider_discovery_order
  WHERE provider_uuid = OLD.provider_uuid AND route_id = OLD.route_id
    AND approval_revision = OLD.approval_revision AND binding_revision = OLD.binding_revision
    AND committing_start IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'Ordered provider discovery requires a compatible writer');
END;
