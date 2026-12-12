ALTER TABLE `game_rooms` ADD `owner_account` text;--> statement-breakpoint
CREATE INDEX `game_rooms_owner_account_idx` ON `game_rooms` (`owner_account`);