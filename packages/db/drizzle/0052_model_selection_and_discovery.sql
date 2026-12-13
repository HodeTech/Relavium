CREATE TABLE `local_model_selections` (
	`scope` text NOT NULL,
	`owner_id` text NOT NULL,
	`revision` integer NOT NULL,
	`value` text,
	`writing` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`scope`, `owner_id`),
	CONSTRAINT "model_selection_revision" CHECK("local_model_selections"."revision" BETWEEN 1 AND 9007199254740991),
	CONSTRAINT "model_selection_scope" CHECK("local_model_selections"."scope" IN ('session','project','plan')),
	CONSTRAINT "model_selection_live_session" CHECK("local_model_selections"."scope" != 'session' OR "local_model_selections"."value" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE `model_diagnostics` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`route_key` text NOT NULL,
	`billing` text NOT NULL,
	`operation` text NOT NULL,
	`binding_revision` integer NOT NULL,
	`status` text NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`usage` text,
	CONSTRAINT "model_diagnostic_completion" CHECK(("model_diagnostics"."status" = 'pending') = ("model_diagnostics"."finished_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `provider_discovery_order` (
	`provider_uuid` text NOT NULL,
	`route_id` text NOT NULL,
	`approval_revision` integer NOT NULL,
	`binding_revision` integer NOT NULL,
	`last_started` integer NOT NULL,
	`last_attempt` integer NOT NULL,
	`last_complete` integer NOT NULL,
	`committing_start` integer,
	`format_version` integer NOT NULL,
	`list_scope` text NOT NULL,
	`coverage` text NOT NULL,
	PRIMARY KEY(`provider_uuid`, `route_id`, `approval_revision`, `binding_revision`),
	FOREIGN KEY (`provider_uuid`) REFERENCES `operator_provider_identities`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "provider_discovery_order_revisions" CHECK("provider_discovery_order"."approval_revision" > 0 AND "provider_discovery_order"."binding_revision" >= 0),
	CONSTRAINT "provider_discovery_order_starts" CHECK("provider_discovery_order"."last_started" BETWEEN 1 AND 9007199254740991 AND "provider_discovery_order"."last_attempt" BETWEEN 0 AND "provider_discovery_order"."last_started" AND "provider_discovery_order"."last_complete" BETWEEN 0 AND "provider_discovery_order"."last_attempt" AND ("provider_discovery_order"."committing_start" IS NULL OR "provider_discovery_order"."committing_start" BETWEEN 1 AND "provider_discovery_order"."last_started")),
	CONSTRAINT "provider_discovery_order_scope" CHECK("provider_discovery_order"."format_version" = 1 AND "provider_discovery_order"."list_scope" = 'route-models' AND (("provider_discovery_order"."coverage" = 'legacy-filtered' AND "provider_discovery_order"."last_complete" = 0) OR ("provider_discovery_order"."coverage" = 'inventory' AND "provider_discovery_order"."last_complete" > 0)))
);
--> statement-breakpoint
CREATE TABLE `provider_draft_origins` (
	`provider_id` text PRIMARY KEY NOT NULL,
	`draft_revision` integer NOT NULL,
	`definition_sha256` text NOT NULL,
	`origin` text NOT NULL
);
--> statement-breakpoint
-- The admitting writer only opens these gates within its own immediate transaction.
CREATE TRIGGER provider_discovery_refreshes_admission_insert BEFORE INSERT ON provider_discovery_refreshes
WHEN EXISTS (SELECT 1 FROM provider_discovery_order WHERE provider_uuid = NEW.provider_uuid AND route_id = NEW.route_id AND approval_revision = NEW.approval_revision AND binding_revision = NEW.binding_revision AND committing_start IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Ordered provider discovery requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER provider_discovery_refreshes_admission_update BEFORE UPDATE ON provider_discovery_refreshes
WHEN EXISTS (SELECT 1 FROM provider_discovery_order WHERE provider_uuid = OLD.provider_uuid AND route_id = OLD.route_id AND approval_revision = OLD.approval_revision AND binding_revision = OLD.binding_revision AND committing_start IS NULL) OR EXISTS (SELECT 1 FROM provider_discovery_order WHERE provider_uuid = NEW.provider_uuid AND route_id = NEW.route_id AND approval_revision = NEW.approval_revision AND binding_revision = NEW.binding_revision AND committing_start IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Ordered provider discovery requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER provider_discovery_refreshes_admission_delete BEFORE DELETE ON provider_discovery_refreshes
WHEN EXISTS (SELECT 1 FROM provider_discovery_order WHERE provider_uuid = OLD.provider_uuid AND route_id = OLD.route_id AND approval_revision = OLD.approval_revision AND binding_revision = OLD.binding_revision AND committing_start IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Ordered provider discovery requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER provider_model_observations_admission_insert BEFORE INSERT ON provider_model_observations
WHEN EXISTS (SELECT 1 FROM provider_discovery_order WHERE provider_uuid = NEW.provider_uuid AND route_id = NEW.route_id AND approval_revision = NEW.approval_revision AND binding_revision = NEW.binding_revision AND committing_start IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Ordered provider discovery requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER provider_model_observations_admission_update BEFORE UPDATE ON provider_model_observations
WHEN EXISTS (SELECT 1 FROM provider_discovery_order WHERE provider_uuid = OLD.provider_uuid AND route_id = OLD.route_id AND approval_revision = OLD.approval_revision AND binding_revision = OLD.binding_revision AND committing_start IS NULL) OR EXISTS (SELECT 1 FROM provider_discovery_order WHERE provider_uuid = NEW.provider_uuid AND route_id = NEW.route_id AND approval_revision = NEW.approval_revision AND binding_revision = NEW.binding_revision AND committing_start IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Ordered provider discovery requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER provider_model_observations_admission_delete BEFORE DELETE ON provider_model_observations
WHEN EXISTS (SELECT 1 FROM provider_discovery_order WHERE provider_uuid = OLD.provider_uuid AND route_id = OLD.route_id AND approval_revision = OLD.approval_revision AND binding_revision = OLD.binding_revision AND committing_start IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Ordered provider discovery requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER agent_sessions_admission_insert BEFORE INSERT ON agent_sessions
WHEN EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'session' AND owner_id = NEW.id AND writing = 0)
BEGIN
  SELECT RAISE(ABORT, 'Protected model selection requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER agent_sessions_admission_update BEFORE UPDATE ON agent_sessions
WHEN EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'session' AND owner_id = OLD.id AND writing = 0) OR EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'session' AND owner_id = NEW.id AND writing = 0)
BEGIN
  SELECT RAISE(ABORT, 'Protected model selection requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER agent_sessions_admission_delete BEFORE DELETE ON agent_sessions
WHEN EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'session' AND owner_id = OLD.id AND writing = 0)
BEGIN
  SELECT RAISE(ABORT, 'Protected model selection requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER session_messages_admission_insert BEFORE INSERT ON session_messages
WHEN EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'session' AND owner_id = NEW.session_id AND writing = 0)
BEGIN
  SELECT RAISE(ABORT, 'Protected model selection requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER session_messages_admission_update BEFORE UPDATE ON session_messages
WHEN EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'session' AND owner_id = OLD.session_id AND writing = 0) OR EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'session' AND owner_id = NEW.session_id AND writing = 0)
BEGIN
  SELECT RAISE(ABORT, 'Protected model selection requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER session_messages_admission_delete BEFORE DELETE ON session_messages
WHEN EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'session' AND owner_id = OLD.session_id AND writing = 0)
BEGIN
  SELECT RAISE(ABORT, 'Protected model selection requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER project_chat_model_defaults_admission_insert BEFORE INSERT ON project_chat_model_defaults
WHEN EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'project' AND owner_id = NEW.project_key AND writing = 0)
BEGIN
  SELECT RAISE(ABORT, 'Protected model selection requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER project_chat_model_defaults_admission_update BEFORE UPDATE ON project_chat_model_defaults
WHEN EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'project' AND owner_id = OLD.project_key AND writing = 0) OR EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'project' AND owner_id = NEW.project_key AND writing = 0)
BEGIN
  SELECT RAISE(ABORT, 'Protected model selection requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER project_chat_model_defaults_admission_delete BEFORE DELETE ON project_chat_model_defaults
WHEN EXISTS (SELECT 1 FROM local_model_selections WHERE scope = 'project' AND owner_id = OLD.project_key AND writing = 0)
BEGIN
  SELECT RAISE(ABORT, 'Protected model selection requires a compatible writer');
END;
