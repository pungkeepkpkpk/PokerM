CREATE TABLE `live_round` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`snapshot` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `round_activity` (
	`round_id` text PRIMARY KEY NOT NULL,
	`moves` text NOT NULL
);
