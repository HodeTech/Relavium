ALTER TABLE `route_unpriced_grants` ADD `parent_session_scope_sha256` text;--> statement-breakpoint
CREATE INDEX `idx_route_unpriced_parent` ON `route_unpriced_grants` (`parent_session_scope_sha256`);
--> statement-breakpoint
-- Cover older writers which inserted owners after the 0062 backfill.
-- No title, transcript or usage counters are read or changed.
INSERT INTO session_names (session_id)
 SELECT a.id FROM agent_sessions a
 LEFT JOIN session_names n ON n.session_id = a.id
 WHERE n.session_id IS NULL;
--> statement-breakpoint
-- Keep existing rows intact. SQLite's dynamic typing admits fractional
-- counts and non-numeric timestamps under plain range checks. Validate all
-- new writes without rebuilding foreign-key tables or dropping usage guards.
CREATE TRIGGER session_names_shape_insert BEFORE INSERT ON session_names
WHEN typeof(NEW.revision) <> 'integer'
  OR typeof(NEW.clipped) <> 'integer'
  OR (NEW.seed = 'pending' AND NEW.source NOT IN ('none','user'))
  OR (NEW.seed = 'legacy' AND NEW.source = 'model')
  OR (NEW.source <> 'none' AND (
    typeof(NEW.value) <> 'text' OR length(CAST(NEW.value AS blob)) > 512
    OR typeof(NEW.comparison) <> 'text' OR length(CAST(NEW.comparison AS blob)) > 1024
    OR instr(NEW.value, char(0)) OR instr(NEW.comparison, char(0))))
  OR (NEW.title_generation IS NOT NULL AND NEW.title_generation <> '' AND (
    typeof(NEW.title_generation) <> 'text' OR length(CAST(NEW.title_generation AS blob)) <> 36
    OR NEW.title_generation NOT GLOB '????????-????-????-????-????????????'
    OR length(replace(NEW.title_generation,'-','')) <> 32
    OR replace(NEW.title_generation,'-','') GLOB '*[^0-9a-fA-F]*'))
BEGIN
  SELECT RAISE(ABORT, 'invalid_session_names_shape');
END;
--> statement-breakpoint
CREATE TRIGGER session_names_shape_update BEFORE UPDATE ON session_names
WHEN typeof(NEW.revision) <> 'integer'
  OR typeof(NEW.clipped) <> 'integer'
  OR (NEW.seed = 'pending' AND NEW.source NOT IN ('none','user'))
  OR (NEW.seed = 'legacy' AND NEW.source = 'model')
  OR (NEW.source <> 'none' AND (
    typeof(NEW.value) <> 'text' OR length(CAST(NEW.value AS blob)) > 512
    OR typeof(NEW.comparison) <> 'text' OR length(CAST(NEW.comparison AS blob)) > 1024
    OR instr(NEW.value, char(0)) OR instr(NEW.comparison, char(0))))
  OR (NEW.title_generation IS NOT NULL AND NEW.title_generation <> '' AND (
    typeof(NEW.title_generation) <> 'text' OR length(CAST(NEW.title_generation AS blob)) <> 36
    OR NEW.title_generation NOT GLOB '????????-????-????-????-????????????'
    OR length(replace(NEW.title_generation,'-','')) <> 32
    OR replace(NEW.title_generation,'-','') GLOB '*[^0-9a-fA-F]*'))
BEGIN
  SELECT RAISE(ABORT, 'invalid_session_names_shape');
END;
--> statement-breakpoint
CREATE TRIGGER session_title_usage_shape_insert BEFORE INSERT ON session_title_usage
WHEN typeof(NEW.input) <> 'integer' OR typeof(NEW.output) <> 'integer'
  OR typeof(NEW.calls) <> 'integer' OR typeof(NEW.unknown) <> 'integer'
  OR typeof(NEW.cost_microcents) <> 'integer' OR typeof(NEW.revision) <> 'integer'
  OR typeof(NEW.invocation) <> 'text' OR NOT json_valid(NEW.invocation)
  OR json_type(NEW.invocation) <> 'object'
BEGIN
  SELECT RAISE(ABORT, 'invalid_session_title_usage_shape');
END;
--> statement-breakpoint
CREATE TRIGGER session_title_usage_shape_update BEFORE UPDATE ON session_title_usage
WHEN typeof(NEW.input) <> 'integer' OR typeof(NEW.output) <> 'integer'
  OR typeof(NEW.calls) <> 'integer' OR typeof(NEW.unknown) <> 'integer'
  OR typeof(NEW.cost_microcents) <> 'integer' OR typeof(NEW.revision) <> 'integer'
  OR typeof(NEW.invocation) <> 'text' OR NOT json_valid(NEW.invocation)
  OR json_type(NEW.invocation) <> 'object'
BEGIN
  SELECT RAISE(ABORT, 'invalid_session_title_usage_shape');
END;
--> statement-breakpoint
CREATE TRIGGER title_activations_shape_insert BEFORE INSERT ON title_activations
WHEN typeof(NEW.activation) <> 'text' OR length(CAST(NEW.activation AS blob)) > 32768
  OR NOT json_valid(NEW.activation) OR json_type(NEW.activation) <> 'object'
BEGIN
  SELECT RAISE(ABORT, 'invalid_title_activations_shape');
END;
--> statement-breakpoint
CREATE TRIGGER title_activations_shape_update BEFORE UPDATE ON title_activations
WHEN typeof(NEW.activation) <> 'text' OR length(CAST(NEW.activation AS blob)) > 32768
  OR NOT json_valid(NEW.activation) OR json_type(NEW.activation) <> 'object'
BEGIN
  SELECT RAISE(ABORT, 'invalid_title_activations_shape');
END;
--> statement-breakpoint
CREATE TRIGGER chat_removals_shape_insert BEFORE INSERT ON chat_removals
WHEN typeof(NEW.removed_at) <> 'integer' OR NEW.removed_at NOT BETWEEN 1 AND 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'invalid_chat_removals_shape');
END;
--> statement-breakpoint
CREATE TRIGGER chat_removals_shape_update BEFORE UPDATE ON chat_removals
WHEN typeof(NEW.removed_at) <> 'integer' OR NEW.removed_at NOT BETWEEN 1 AND 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'invalid_chat_removals_shape');
END;
--> statement-breakpoint
CREATE TRIGGER run_removals_shape_insert BEFORE INSERT ON run_removals
WHEN typeof(NEW.removed_at) <> 'integer' OR NEW.removed_at NOT BETWEEN 1 AND 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'invalid_run_removals_shape');
END;
--> statement-breakpoint
CREATE TRIGGER run_removals_shape_update BEFORE UPDATE ON run_removals
WHEN typeof(NEW.removed_at) <> 'integer' OR NEW.removed_at NOT BETWEEN 1 AND 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'invalid_run_removals_shape');
END;
--> statement-breakpoint
CREATE TRIGGER removed_session_activity_shape_insert BEFORE INSERT ON removed_session_activity
WHEN typeof(NEW.removed_at) <> 'integer' OR NEW.removed_at NOT BETWEEN 1 AND 9007199254740991
  OR typeof(NEW.created_at) <> 'integer' OR typeof(NEW.updated_at) <> 'integer'
  OR typeof(NEW.payload_json) <> 'text' OR length(CAST(NEW.payload_json AS blob)) > 262144
  OR NOT json_valid(NEW.payload_json)
BEGIN
  SELECT RAISE(ABORT, 'invalid_removed_session_activity_shape');
END;
--> statement-breakpoint
CREATE TRIGGER removed_session_activity_shape_update BEFORE UPDATE ON removed_session_activity
WHEN typeof(NEW.removed_at) <> 'integer' OR NEW.removed_at NOT BETWEEN 1 AND 9007199254740991
  OR typeof(NEW.created_at) <> 'integer' OR typeof(NEW.updated_at) <> 'integer'
  OR typeof(NEW.payload_json) <> 'text' OR length(CAST(NEW.payload_json AS blob)) > 262144
  OR NOT json_valid(NEW.payload_json)
BEGIN
  SELECT RAISE(ABORT, 'invalid_removed_session_activity_shape');
END;
--> statement-breakpoint
CREATE TRIGGER route_unpriced_grants_shape_insert BEFORE INSERT ON route_unpriced_grants
WHEN NEW.parent_session_scope_sha256 IS NOT NULL AND (
  typeof(NEW.parent_session_scope_sha256) <> 'text'
  OR length(CAST(NEW.parent_session_scope_sha256 AS blob)) <> 64
  OR NEW.parent_session_scope_sha256 GLOB '*[^0-9a-f]*')
BEGIN
  SELECT RAISE(ABORT, 'invalid_route_unpriced_grants_shape');
END;
--> statement-breakpoint
CREATE TRIGGER route_unpriced_grants_shape_update BEFORE UPDATE ON route_unpriced_grants
WHEN NEW.parent_session_scope_sha256 IS NOT NULL AND (
  typeof(NEW.parent_session_scope_sha256) <> 'text'
  OR length(CAST(NEW.parent_session_scope_sha256 AS blob)) <> 64
  OR NEW.parent_session_scope_sha256 GLOB '*[^0-9a-f]*')
BEGIN
  SELECT RAISE(ABORT, 'invalid_route_unpriced_grants_shape');
END;
