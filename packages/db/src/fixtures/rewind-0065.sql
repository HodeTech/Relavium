-- Used to simulate predecessor schemas in 0063 and 0064 rollback fixtures only.
DROP TRIGGER session_names_shape_insert;
DROP TRIGGER session_names_shape_update;
DROP TRIGGER session_title_usage_shape_insert;
DROP TRIGGER session_title_usage_shape_update;
DROP TRIGGER title_activations_shape_insert;
DROP TRIGGER title_activations_shape_update;
DROP TRIGGER chat_removals_shape_insert;
DROP TRIGGER chat_removals_shape_update;
DROP TRIGGER run_removals_shape_insert;
DROP TRIGGER run_removals_shape_update;
DROP TRIGGER removed_session_activity_shape_insert;
DROP TRIGGER removed_session_activity_shape_update;
DROP TRIGGER route_unpriced_grants_shape_insert;
DROP TRIGGER route_unpriced_grants_shape_update;
DROP INDEX idx_route_unpriced_parent;
ALTER TABLE route_unpriced_grants DROP COLUMN parent_session_scope_sha256;
