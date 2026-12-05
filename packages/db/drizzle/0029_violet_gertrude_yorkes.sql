CREATE TABLE `run_admission_writes` (
	`run_id` text PRIMARY KEY NOT NULL
);

--> statement-breakpoint
-- ADR-0196: the durable event log is the only source of active dispatch holds.
-- The guard is enforced by SQLite even for an already-open predecessor connection.
CREATE VIEW active_run_dispatch_holds AS
SELECT blocked.run_id, MAX(blocked.seq) AS blocked_seq
FROM run_events AS blocked
WHERE blocked.event_type = 'run:dispatch_blocked'
  AND NOT EXISTS (
    SELECT 1 FROM run_events AS released
    WHERE released.run_id = blocked.run_id
      AND released.event_type = 'run:dispatch_released'
      AND released.seq > blocked.seq
  )
GROUP BY blocked.run_id;
--> statement-breakpoint
CREATE TRIGGER run_dispatch_hold_run_update
BEFORE UPDATE ON runs
WHEN EXISTS (SELECT 1 FROM active_run_dispatch_holds WHERE run_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'dispatch admission is held');
END;
--> statement-breakpoint
CREATE TRIGGER run_dispatch_hold_run_delete
BEFORE DELETE ON runs
WHEN EXISTS (SELECT 1 FROM active_run_dispatch_holds WHERE run_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'dispatch admission is held');
END;
--> statement-breakpoint
CREATE TRIGGER run_dispatch_hold_event_insert
BEFORE INSERT ON run_events
WHEN EXISTS (
  SELECT 1 FROM active_run_dispatch_holds AS held
  WHERE held.run_id = NEW.run_id
    AND NOT COALESCE((
      NEW.event_type = 'run:dispatch_released'
      AND NEW.seq > held.blocked_seq
      AND json_extract(NEW.payload_json, '$.type') = 'run:dispatch_released'
      AND json_extract(NEW.payload_json, '$.blockedSequenceNumber') = held.blocked_seq
    ), 0)
)
BEGIN
  SELECT RAISE(ABORT, 'dispatch admission is held');
END;
--> statement-breakpoint
CREATE TRIGGER run_dispatch_hold_event_update
BEFORE UPDATE ON run_events
WHEN EXISTS (
  SELECT 1 FROM active_run_dispatch_holds
  WHERE run_id = OLD.run_id OR run_id = NEW.run_id
)
BEGIN
  SELECT RAISE(ABORT, 'dispatch admission is held');
END;
--> statement-breakpoint
CREATE TRIGGER run_dispatch_hold_event_delete
BEFORE DELETE ON run_events
WHEN EXISTS (SELECT 1 FROM active_run_dispatch_holds WHERE run_id = OLD.run_id)
BEGIN
  SELECT RAISE(ABORT, 'dispatch admission is held');
END;
--> statement-breakpoint
-- Version-aware history writes acquire a transaction-local witness, removed before
-- commit; predecessor clients can never inadvertently reconcile an active v2 run.
CREATE TRIGGER run_admission_writer_run_update
BEFORE UPDATE ON runs
WHEN OLD.catalog_admission_version = 2
  AND OLD.status IN ('pending', 'running', 'paused')
  AND NOT EXISTS (SELECT 1 FROM run_admission_writes WHERE run_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'active admission requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER run_admission_writer_run_delete
BEFORE DELETE ON runs
WHEN OLD.catalog_admission_version = 2
  AND OLD.status IN ('pending', 'running', 'paused')
  AND NOT EXISTS (SELECT 1 FROM run_admission_writes WHERE run_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'active admission requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER run_admission_writer_event_insert
BEFORE INSERT ON run_events
WHEN EXISTS (SELECT 1 FROM runs WHERE id = NEW.run_id AND catalog_admission_version = 2)
  AND NOT EXISTS (SELECT 1 FROM run_admission_writes WHERE run_id = NEW.run_id)
BEGIN
  SELECT RAISE(ABORT, 'active admission requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER run_admission_writer_event_update
BEFORE UPDATE ON run_events
WHEN EXISTS (
  SELECT 1 FROM runs
  WHERE id IN (OLD.run_id, NEW.run_id)
    AND catalog_admission_version = 2 AND status IN ('pending', 'running', 'paused')
)
BEGIN
  SELECT RAISE(ABORT, 'active admission history cannot be rewritten');
END;
--> statement-breakpoint
CREATE TRIGGER run_admission_writer_event_delete
BEFORE DELETE ON run_events
WHEN EXISTS (
  SELECT 1 FROM runs
  WHERE id = OLD.run_id AND catalog_admission_version = 2
    AND status IN ('pending', 'running', 'paused')
)
BEGIN
  SELECT RAISE(ABORT, 'active admission history cannot be deleted');
END;
