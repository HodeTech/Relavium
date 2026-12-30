CREATE TABLE `composition_runs` (
	`run_id` text PRIMARY KEY NOT NULL,
	`root_run_id` text NOT NULL,
	`parent_run_id` text,
	`parent_node_id` text,
	`parent_attempt` integer,
	`depth` integer NOT NULL,
	`plan_digest` text NOT NULL,
	`invocation_digest` text NOT NULL,
	`snapshot_json` text,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`root_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parent_run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "composition_position" CHECK(("composition_runs"."run_id" = "composition_runs"."root_run_id" AND "composition_runs"."depth"=0 AND "composition_runs"."snapshot_json" IS NOT NULL AND "composition_runs"."parent_run_id" IS NULL AND "composition_runs"."parent_node_id" IS NULL AND "composition_runs"."parent_attempt" IS NULL) OR
 ("composition_runs"."run_id" <> "composition_runs"."root_run_id" AND "composition_runs"."depth" BETWEEN 1 AND 3 AND "composition_runs"."snapshot_json" IS NULL AND "composition_runs"."parent_run_id" IS NOT NULL AND "composition_runs"."parent_run_id" <> "composition_runs"."run_id" AND "composition_runs"."parent_node_id" IS NOT NULL AND "composition_runs"."parent_attempt" IS NOT NULL AND "composition_runs"."parent_attempt" >= 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_composition_attempt` ON `composition_runs` (`parent_run_id`,`parent_node_id`,`parent_attempt`);--> statement-breakpoint
CREATE INDEX `idx_composition_root` ON `composition_runs` (`root_run_id`,`depth`);--> statement-breakpoint
CREATE TABLE `composition_writes` (
	`run_id` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
-- ADR-0283. A v2 client already attached to this database has no v3
-- witness, including during the interval before the first owned event.
CREATE TRIGGER composition_run_insert BEFORE INSERT ON runs
WHEN NEW.catalog_admission_version = 3
 AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = NEW.id)
BEGIN
 SELECT RAISE(ABORT, 'composition requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER composition_runs_update BEFORE UPDATE ON runs
WHEN (OLD.catalog_admission_version = 3 AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = OLD.id))
  OR (NEW.catalog_admission_version = 3 AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = NEW.id))
BEGIN
 SELECT RAISE(ABORT, 'composition requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER composition_runs_delete BEFORE DELETE ON runs
WHEN (OLD.catalog_admission_version = 3 AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = OLD.id))
BEGIN
 SELECT RAISE(ABORT, 'composition requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER composition_run_events_insert BEFORE INSERT ON run_events
WHEN (EXISTS (SELECT 1 FROM runs WHERE id = NEW.run_id AND catalog_admission_version = 3) AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = NEW.run_id))
BEGIN
 SELECT RAISE(ABORT, 'composition requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER composition_run_events_update BEFORE UPDATE ON run_events
WHEN (EXISTS (SELECT 1 FROM runs WHERE id = OLD.run_id AND catalog_admission_version = 3) AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = OLD.run_id))
  OR (EXISTS (SELECT 1 FROM runs WHERE id = NEW.run_id AND catalog_admission_version = 3) AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = NEW.run_id))
BEGIN
 SELECT RAISE(ABORT, 'composition requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER composition_run_events_delete BEFORE DELETE ON run_events
WHEN (EXISTS (SELECT 1 FROM runs WHERE id = OLD.run_id AND catalog_admission_version = 3) AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = OLD.run_id))
BEGIN
 SELECT RAISE(ABORT, 'composition requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER composition_run_leases_insert BEFORE INSERT ON run_leases
WHEN (EXISTS (SELECT 1 FROM runs WHERE id = NEW.run_id AND catalog_admission_version = 3) AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = NEW.run_id))
BEGIN
 SELECT RAISE(ABORT, 'composition requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER composition_run_leases_update BEFORE UPDATE ON run_leases
WHEN (EXISTS (SELECT 1 FROM runs WHERE id = OLD.run_id AND catalog_admission_version = 3) AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = OLD.run_id))
  OR (EXISTS (SELECT 1 FROM runs WHERE id = NEW.run_id AND catalog_admission_version = 3) AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = NEW.run_id))
BEGIN
 SELECT RAISE(ABORT, 'composition requires a compatible writer');
END;
--> statement-breakpoint
CREATE TRIGGER composition_run_leases_delete BEFORE DELETE ON run_leases
WHEN (EXISTS (SELECT 1 FROM runs WHERE id = OLD.run_id AND catalog_admission_version = 3) AND NOT EXISTS (SELECT 1 FROM composition_writes WHERE run_id = OLD.run_id))
BEGIN
 SELECT RAISE(ABORT, 'composition requires a compatible writer');
END;
