CREATE TABLE `paper_chats` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`paper_id` integer NOT NULL,
	`question` text NOT NULL,
	`answer` text NOT NULL,
	`page` integer NOT NULL DEFAULT 0,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `paper_chats_paper_idx` ON `paper_chats` (`paper_id`);
