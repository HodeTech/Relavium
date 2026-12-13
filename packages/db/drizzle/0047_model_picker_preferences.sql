CREATE TABLE `model_picker_preferences` (
	`provider` text NOT NULL,
	`route` text NOT NULL,
	`model` text NOT NULL,
	`alias` text,
	`alias_key` text,
	`favorite` integer DEFAULT false NOT NULL,
	`hidden` integer DEFAULT false NOT NULL,
	`last_selected_at` integer,
	PRIMARY KEY(`provider`, `route`, `model`),
	CONSTRAINT "model_picker_preferences_alias_pair" CHECK(("model_picker_preferences"."alias" IS NULL) = ("model_picker_preferences"."alias_key" IS NULL)),
	CONSTRAINT "model_picker_preferences_flags" CHECK("model_picker_preferences"."favorite" IN (0, 1) AND "model_picker_preferences"."hidden" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_model_picker_preferences_alias` ON `model_picker_preferences` (`provider`,`alias_key`);--> statement-breakpoint
CREATE TABLE `project_chat_model_defaults` (
	`project_key` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`route` text,
	`route_key` text,
	CONSTRAINT "project_chat_model_defaults_project_key" CHECK(length("project_chat_model_defaults"."project_key") = 64),
	CONSTRAINT "project_chat_model_defaults_route_pair" CHECK(("project_chat_model_defaults"."route" IS NULL) = ("project_chat_model_defaults"."route_key" IS NULL))
);
