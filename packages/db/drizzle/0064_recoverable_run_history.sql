CREATE TABLE `removed_session_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`kind` text NOT NULL,
	`ref_id` text NOT NULL,
	`status` text NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`working_dir` text NOT NULL,
	`operation_id` text NOT NULL,
	`removed_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "removed_session_activity_kind" CHECK("removed_session_activity"."kind" in ('worker','inline_workflow')),
	CONSTRAINT "removed_session_activity_identity" CHECK(length("removed_session_activity"."operation_id") > 0 and length("removed_session_activity"."working_dir") > 0 and "removed_session_activity"."removed_at" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_removed_session_activity_ref` ON `removed_session_activity` (`session_id`,`kind`,`ref_id`);--> statement-breakpoint
CREATE INDEX `idx_removed_session_activity_scope` ON `removed_session_activity` (`working_dir`,"removed_at" desc,"id" desc);--> statement-breakpoint
CREATE TABLE `run_removals` (
	`run_id` text PRIMARY KEY NOT NULL,
	`operation_id` text NOT NULL,
	`project_root` text NOT NULL,
	`removed_at` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "run_removals_identity" CHECK(length("run_removals"."operation_id") > 0 and length("run_removals"."project_root") > 0 and "run_removals"."removed_at" > 0)
);
--> statement-breakpoint
CREATE INDEX `idx_run_removals_scope` ON `run_removals` (`project_root`,"removed_at" desc,"run_id" desc);--> statement-breakpoint
ALTER TABLE `session_activity` ADD `working_dir` text;--> statement-breakpoint
CREATE INDEX `idx_session_activity_scope` ON `session_activity` (`working_dir`,"updated_at" desc,"id" desc);
--> statement-breakpoint
-- Fill missing project keys even for activity owned by a soft-deleted chat.
UPDATE session_activity SET working_dir = (
  SELECT working_dir FROM agent_sessions WHERE id = session_activity.session_id
)
WHERE session_activity.working_dir IS NULL;
--> statement-breakpoint
-- Older writers know only session_activity. Enforce a shared identity
-- and newest-32 retention limit across both lists.
CREATE TRIGGER session_activity_insert_guard
BEFORE INSERT ON session_activity
WHEN EXISTS (SELECT 1 FROM removed_session_activity WHERE id = NEW.id)
  OR EXISTS (SELECT 1 FROM removed_session_activity WHERE session_id = NEW.session_id AND kind = NEW.kind AND ref_id = NEW.ref_id)
BEGIN
  SELECT RAISE(ABORT, 'activity_history_conflict');
END;
--> statement-breakpoint
CREATE TRIGGER session_activity_identity_guard
BEFORE UPDATE OF id,session_id,kind,ref_id ON session_activity
WHEN EXISTS (SELECT 1 FROM removed_session_activity WHERE id = NEW.id)
  OR EXISTS (SELECT 1 FROM removed_session_activity WHERE session_id = NEW.session_id AND kind = NEW.kind AND ref_id = NEW.ref_id)
BEGIN
  SELECT RAISE(ABORT, 'activity_history_conflict');
END;
--> statement-breakpoint
CREATE TRIGGER removed_session_activity_insert_guard
BEFORE INSERT ON removed_session_activity
WHEN EXISTS (SELECT 1 FROM session_activity WHERE id = NEW.id)
  OR EXISTS (SELECT 1 FROM session_activity WHERE session_id = NEW.session_id AND kind = NEW.kind AND ref_id = NEW.ref_id)
BEGIN
  SELECT RAISE(ABORT, 'activity_history_conflict');
END;
--> statement-breakpoint
CREATE TRIGGER removed_session_activity_identity_guard
BEFORE UPDATE OF id,session_id,kind,ref_id ON removed_session_activity
WHEN EXISTS (SELECT 1 FROM session_activity WHERE id = NEW.id)
  OR EXISTS (SELECT 1 FROM session_activity WHERE session_id = NEW.session_id AND kind = NEW.kind AND ref_id = NEW.ref_id)
BEGIN
  SELECT RAISE(ABORT, 'activity_history_conflict');
END;
--> statement-breakpoint
CREATE TRIGGER session_activity_paging_key AFTER INSERT ON session_activity
BEGIN
  UPDATE session_activity
     SET working_dir = (SELECT working_dir FROM agent_sessions WHERE id = NEW.session_id)
   WHERE id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER session_activity_shared_retention AFTER INSERT ON session_activity
WHEN EXISTS (SELECT 1 FROM removed_session_activity WHERE session_id = NEW.session_id)
BEGIN
  DELETE FROM removed_session_activity WHERE id IN (
    SELECT id FROM (
      SELECT id, created_at FROM session_activity WHERE session_id = NEW.session_id
      UNION ALL
      SELECT id, created_at FROM removed_session_activity WHERE session_id = NEW.session_id
    ) ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET 32
  );
  DELETE FROM session_activity WHERE id IN (
    SELECT id FROM (
      SELECT id, created_at FROM session_activity WHERE session_id = NEW.session_id
      UNION ALL
      SELECT id, created_at FROM removed_session_activity WHERE session_id = NEW.session_id
    ) ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET 32
  );
END;
