CREATE TABLE `ledger` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`data` text NOT NULL,
	`username` text NOT NULL,
	`password` text NOT NULL,
	`view_key` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `login_limits` (
	`subject` text PRIMARY KEY NOT NULL,
	`block` integer NOT NULL,
	`attempts` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `admin_sessions` (
	`token` text PRIMARY KEY NOT NULL,
	`expires` integer NOT NULL
);
