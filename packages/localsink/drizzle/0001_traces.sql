CREATE TABLE `spans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`trace_id` text NOT NULL,
	`span_id` text NOT NULL,
	`parent_span_id` text,
	`service_name` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`start_us` integer NOT NULL,
	`duration_ns` integer NOT NULL,
	`status` text NOT NULL,
	`status_message` text,
	`scope` text,
	`attributes` text,
	`resource` text,
	`events` text,
	`links` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_spans_trace_id_span_id` ON `spans` (`trace_id`,`span_id`);--> statement-breakpoint
CREATE TABLE `traces` (
	`trace_id` text PRIMARY KEY NOT NULL,
	`start_us` integer NOT NULL,
	`end_us` integer NOT NULL,
	`span_count` integer NOT NULL,
	`error_count` integer NOT NULL,
	`root_id` integer
);
