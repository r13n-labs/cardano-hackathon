CREATE TABLE `data_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`dataset` text NOT NULL,
	`fetched_ms` integer NOT NULL,
	`as_of` text,
	`row_count` integer NOT NULL,
	`dropped` integer NOT NULL,
	`body` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `data_snapshots_dataset_fetched` ON `data_snapshots` (`dataset`,`fetched_ms`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`payload` text NOT NULL,
	`status` text NOT NULL,
	`run_after_ms` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer NOT NULL,
	`lease_owner` text,
	`lease_expires_ms` integer,
	`last_error` text,
	`created_ms` integer NOT NULL,
	`updated_ms` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_kind_dedupe_key` ON `jobs` (`kind`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `jobs_status_run_after` ON `jobs` (`status`,`run_after_ms`);--> statement-breakpoint
CREATE TABLE `outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`attempt` integer NOT NULL,
	`topic` text NOT NULL,
	`payload` text NOT NULL,
	`created_ms` integer NOT NULL,
	`delivered_ms` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outbox_job_attempt` ON `outbox` (`job_id`,`attempt`);