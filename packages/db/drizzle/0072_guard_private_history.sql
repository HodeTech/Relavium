-- An already-open older reader can bypass the new history selection filters.
-- Keep both recovery handles visible until checked retirement finishes.
CREATE TRIGGER runs_private_visibility
BEFORE UPDATE OF deleted_at, history_archive_id, id ON runs
WHEN (NEW.deleted_at IS NOT NULL OR NEW.history_archive_id IS NOT NULL OR NEW.id <> OLD.id)
  AND EXISTS (SELECT 1 FROM private_run_custody WHERE run_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'private run delivery is pending');
END;
--> statement-breakpoint
CREATE TRIGGER runs_private_removal
BEFORE DELETE ON runs
WHEN EXISTS (SELECT 1 FROM private_run_custody WHERE run_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'private run delivery is pending');
END;
--> statement-breakpoint
CREATE TRIGGER agent_sessions_private_visibility
BEFORE UPDATE OF deleted_at, history_archive_id, id ON agent_sessions
WHEN (NEW.deleted_at IS NOT NULL OR NEW.history_archive_id IS NOT NULL OR NEW.id <> OLD.id)
  AND EXISTS (SELECT 1 FROM private_run_custody WHERE owner_session_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'private run delivery is pending');
END;
--> statement-breakpoint
CREATE TRIGGER agent_sessions_private_removal
BEFORE DELETE ON agent_sessions
WHEN EXISTS (SELECT 1 FROM private_run_custody WHERE owner_session_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'private run delivery is pending');
END;
