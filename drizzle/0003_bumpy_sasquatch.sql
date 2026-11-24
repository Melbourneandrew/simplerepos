CREATE TABLE `login_intents` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `login_intents_expiry` ON `login_intents` (`expires_at`);