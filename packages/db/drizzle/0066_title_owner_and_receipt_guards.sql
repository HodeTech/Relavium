-- A predecessor may set the first title before the current writer has a
-- retained exchange. Preserve that export identity even before its next edit.
CREATE TRIGGER session_pending_title_fixed BEFORE UPDATE OF title ON agent_sessions
WHEN OLD.title IS NOT NULL AND NEW.title IS NOT OLD.title AND EXISTS (
  SELECT 1 FROM session_names WHERE session_id = OLD.id AND seed = 'pending'
)
BEGIN
  SELECT RAISE(ABORT, 'Session export identity is already fixed');
END;
--> statement-breakpoint
-- A name shares the lifetime of its owner. The parent is absent during
-- ON DELETE CASCADE, so physical removal of the entire owner remains valid.
CREATE TRIGGER session_names_owner_delete BEFORE DELETE ON session_names
WHEN EXISTS (SELECT 1 FROM agent_sessions WHERE id = OLD.session_id)
BEGIN
  SELECT RAISE(ABORT, 'Title creation scope is fixed');
END;
--> statement-breakpoint
CREATE TRIGGER session_names_owner_update BEFORE UPDATE OF session_id ON session_names
WHEN NEW.session_id IS NOT OLD.session_id
BEGIN
  SELECT RAISE(ABORT, 'Title creation scope is fixed');
END;
--> statement-breakpoint
-- REPLACE need not fire delete triggers when recursive triggers are off.
CREATE TRIGGER session_names_owner_insert BEFORE INSERT ON session_names
WHEN EXISTS (
  SELECT 1 FROM session_names WHERE session_id = NEW.session_id
    AND title_generation IS NOT NEW.title_generation
)
BEGIN
  SELECT RAISE(ABORT, 'Title creation scope is fixed');
END;
--> statement-breakpoint
CREATE TRIGGER session_title_usage_bounds_insert BEFORE INSERT ON session_title_usage
WHEN length(CAST(NEW.invocation AS blob)) > 4096 OR instr(NEW.invocation, char(0))
  OR typeof(NEW.attempt_id) <> 'text' OR length(CAST(NEW.attempt_id AS blob)) NOT BETWEEN 1 AND 64
  OR instr(NEW.attempt_id, char(0))
  OR typeof(NEW.started_at) <> 'text' OR length(CAST(NEW.started_at AS blob)) NOT BETWEEN 1 AND 64
  OR instr(NEW.started_at, char(0))
  OR (NEW.charged_at IS NOT NULL AND (
    typeof(NEW.charged_at) <> 'text' OR length(CAST(NEW.charged_at AS blob)) NOT BETWEEN 1 AND 64
    OR instr(NEW.charged_at, char(0))))
BEGIN
  SELECT RAISE(ABORT, 'invalid_session_title_usage_shape');
END;
--> statement-breakpoint
CREATE TRIGGER session_title_usage_bounds_update BEFORE UPDATE ON session_title_usage
WHEN length(CAST(NEW.invocation AS blob)) > 4096 OR instr(NEW.invocation, char(0))
  OR typeof(NEW.attempt_id) <> 'text' OR length(CAST(NEW.attempt_id AS blob)) NOT BETWEEN 1 AND 64
  OR instr(NEW.attempt_id, char(0))
  OR typeof(NEW.started_at) <> 'text' OR length(CAST(NEW.started_at AS blob)) NOT BETWEEN 1 AND 64
  OR instr(NEW.started_at, char(0))
  OR (NEW.charged_at IS NOT NULL AND (
    typeof(NEW.charged_at) <> 'text' OR length(CAST(NEW.charged_at AS blob)) NOT BETWEEN 1 AND 64
    OR instr(NEW.charged_at, char(0))))
BEGIN
  SELECT RAISE(ABORT, 'invalid_session_title_usage_shape');
END;
