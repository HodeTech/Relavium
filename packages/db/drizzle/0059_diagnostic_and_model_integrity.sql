CREATE TABLE `__new_session_model_attempts` (
	`session_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`producer_id` text NOT NULL,
	`selection_revision` integer NOT NULL,
	`slot` integer NOT NULL,
	`deployment` text NOT NULL,
	`model` text NOT NULL,
	`state` text NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`cost_microcents` integer,
	`priced` integer,
	PRIMARY KEY(`session_id`, `ordinal`),
	FOREIGN KEY (`session_id`) REFERENCES `agent_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_model_attempt_identity" CHECK(typeof("ordinal") = 'integer' AND "ordinal" BETWEEN 0 AND 9007199254740991 AND "ordinal" > 0
        AND typeof("selection_revision") = 'integer' AND "selection_revision" BETWEEN 0 AND 9007199254740991 AND "selection_revision" > 0
        AND typeof("slot") = 'integer' AND "slot" BETWEEN 0 AND 9007199254740991),
	CONSTRAINT "session_model_attempt_outcome" CHECK(("state" IN ('pending','not_invoked','official_refusal','incomplete')
        AND "input_tokens" IS NULL AND "output_tokens" IS NULL AND "priced" IS NULL AND "cost_microcents" IS NULL)
        OR ("state" = 'complete' AND typeof("input_tokens") = 'integer' AND "input_tokens" BETWEEN 0 AND 9007199254740991 AND typeof("output_tokens") = 'integer' AND "output_tokens" BETWEEN 0 AND 9007199254740991
          AND "priced" IS NOT NULL AND "priced" IN (0,1) AND typeof("cost_microcents") = 'integer' AND "cost_microcents" BETWEEN 0 AND 9007199254740991))
);
--> statement-breakpoint
INSERT INTO `__new_session_model_attempts`("session_id", "ordinal", "producer_id", "selection_revision", "slot", "deployment", "model", "state", "input_tokens", "output_tokens", "cost_microcents", "priced") SELECT "session_id", "ordinal", "producer_id", "selection_revision", "slot", "deployment", "model", "state", "input_tokens", "output_tokens", "cost_microcents", "priced" FROM `session_model_attempts`;--> statement-breakpoint
DROP TABLE `session_model_attempts`;--> statement-breakpoint
ALTER TABLE `__new_session_model_attempts` RENAME TO `session_model_attempts`;--> statement-breakpoint
CREATE TABLE `__new_model_diagnostics` (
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
	CONSTRAINT "model_diagnostic_identity" CHECK("billing" IN ('priced','provider-managed')
        AND "operation" IN ('test','probe','verify','doctor')
        AND "status" IN ('pending','complete','refused','unknown')),
	CONSTRAINT "model_diagnostic_bounds" CHECK(typeof("binding_revision") = 'integer' AND "binding_revision" BETWEEN 0 AND 9007199254740991 AND typeof("started_at") = 'integer' AND "started_at" BETWEEN 0 AND 9007199254740991
        AND ("finished_at" IS NULL OR (typeof("finished_at") = 'integer' AND "finished_at" BETWEEN 0 AND 9007199254740991 AND "finished_at" >= "started_at"))),
	CONSTRAINT "model_diagnostic_completion" CHECK(("status" = 'pending') = ("finished_at" IS NULL))
);
--> statement-breakpoint
-- Preserve insertion order even across gaps and backwards clock changes.
INSERT INTO `__new_model_diagnostics`(rowid, "id", "provider", "model", "route_key", "billing", "operation", "binding_revision", "status", "started_at", "finished_at", "usage") SELECT rowid, "id", "provider", "model", "route_key", "billing", "operation", "binding_revision", "status", "started_at", "finished_at", "usage" FROM `model_diagnostics`;--> statement-breakpoint
DROP TABLE `model_diagnostics`;--> statement-breakpoint
ALTER TABLE `__new_model_diagnostics` RENAME TO `model_diagnostics`;--> statement-breakpoint
CREATE INDEX `idx_model_diagnostic_recent` ON `model_diagnostics` (`started_at`,`id`);--> statement-breakpoint
CREATE INDEX `idx_model_diagnostic_unresolved` ON `model_diagnostics` (`provider`,`model`,`route_key`,`binding_revision`) WHERE "model_diagnostics"."status" IN ('unknown','pending');--> statement-breakpoint
CREATE TABLE `__new_catalog_price_admissions` (
	`channel` text NOT NULL,
	`deployment` text NOT NULL,
	`manifest_sha256` text NOT NULL,
	`route_key` text NOT NULL,
	`candidate_sha256` text NOT NULL,
	`first_seen_at` integer NOT NULL,
	`effective_from` integer NOT NULL,
	`effective_until` integer,
	`price_json` text NOT NULL,
	`baseline_json` text,
	`metered_built_in` integer NOT NULL,
	`bootstrap_qualified` integer NOT NULL,
	PRIMARY KEY(`channel`, `deployment`, `effective_from`),
	FOREIGN KEY (`channel`,`manifest_sha256`) REFERENCES `signed_catalog_receipts`(`channel`,`sha256`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "catalog_price_admission_flags" CHECK("metered_built_in" IN (0,1) AND "bootstrap_qualified" IN (0,1))
);
--> statement-breakpoint
INSERT INTO `__new_catalog_price_admissions`("channel", "deployment", "manifest_sha256", "route_key", "candidate_sha256", "first_seen_at", "effective_from", "effective_until", "price_json", "baseline_json", "metered_built_in", "bootstrap_qualified") SELECT "channel", "deployment", "manifest_sha256", "route_key", "candidate_sha256", "first_seen_at", "effective_from", "effective_until", "price_json", "baseline_json", "metered_built_in", "bootstrap_qualified" FROM `catalog_price_admissions`;--> statement-breakpoint
DROP TABLE `catalog_price_admissions`;--> statement-breakpoint
ALTER TABLE `__new_catalog_price_admissions` RENAME TO `catalog_price_admissions`;
--> statement-breakpoint
-- These tables have live references from prior migrations. Guard their new
-- columns in place so the native publication and session fences remain active.
CREATE TRIGGER native_binding_integrity_insert BEFORE INSERT ON llm_providers
WHEN NEW.native_binding_pending NOT IN (0,1)
  OR typeof(NEW.native_binding_revision) != 'integer'
  OR NEW.native_binding_revision NOT BETWEEN 0 AND 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'Invalid native binding state');
END;
--> statement-breakpoint
CREATE TRIGGER native_binding_integrity_update BEFORE UPDATE OF native_binding_pending, native_binding_revision ON llm_providers
WHEN NEW.native_binding_pending NOT IN (0,1)
  OR typeof(NEW.native_binding_revision) != 'integer'
  OR NEW.native_binding_revision NOT BETWEEN 0 AND 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'Invalid native binding state');
END;
--> statement-breakpoint
CREATE TRIGGER model_selection_integrity_insert BEFORE INSERT ON local_model_selections
WHEN NEW.writing NOT IN (0,1) OR typeof(NEW.revision) != 'integer'
BEGIN
  SELECT RAISE(ABORT, 'Invalid model selection state');
END;
--> statement-breakpoint
CREATE TRIGGER model_selection_integrity_update BEFORE UPDATE OF writing, revision ON local_model_selections
WHEN NEW.writing NOT IN (0,1) OR typeof(NEW.revision) != 'integer'
BEGIN
  SELECT RAISE(ABORT, 'Invalid model selection state');
END;
