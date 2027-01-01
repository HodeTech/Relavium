ALTER TABLE `run_admission_writes` ADD `private_delivery` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- Predecessors already supply a version 2 witness. They cannot retire a
-- private run after a hold is released but before dispatch is restored.
CREATE TRIGGER private_admission_writer
BEFORE INSERT ON run_admission_writes
WHEN NEW.private_delivery <> 1 AND EXISTS (
  SELECT 1 FROM private_run_custody WHERE run_id = NEW.run_id
)
BEGIN
  SELECT RAISE(ABORT, 'private delivery requires a compatible writer');
END;
