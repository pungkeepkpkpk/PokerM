CREATE TABLE `game_role_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text,
	`event` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`room_id`) REFERENCES `game_rooms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `game_rooms` (
	`id` text PRIMARY KEY NOT NULL,
	`invite` text NOT NULL,
	`host` text NOT NULL,
	`revision` integer NOT NULL,
	`snapshot` text NOT NULL,
	`mutation` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `game_rooms_invite_unique` ON `game_rooms` (`invite`);--> statement-breakpoint
CREATE TABLE `game_system_errors` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`at` integer NOT NULL
);
