CREATE TABLE `onboarding_proofs` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`access_issuer` text NOT NULL,
	`access_sub` text NOT NULL,
	`email` text NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_user_id` text,
	FOREIGN KEY (`consumed_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `onboarding_expiry` ON `onboarding_proofs` (`expires_at`);--> statement-breakpoint
CREATE TABLE `quota_windows` (
	`kind` text NOT NULL,
	`scope` text NOT NULL,
	`hour` integer NOT NULL,
	`used` integer NOT NULL,
	PRIMARY KEY(`kind`, `scope`, `hour`),
	CONSTRAINT "quota_positive" CHECK("quota_windows"."used" > 0)
);
--> statement-breakpoint
CREATE TABLE `repository_initializations` (
	`repo_id` text PRIMARY KEY NOT NULL,
	`operation_id` text NOT NULL,
	`candidates` text NOT NULL,
	`evidence` text,
	`status` text NOT NULL,
	`started_at` integer NOT NULL,
	FOREIGN KEY (`repo_id`) REFERENCES `repos`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "initialization_status" CHECK("repository_initializations"."status" in ('pending','uncertain','complete'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `repository_initializations_operation_id_unique` ON `repository_initializations` (`operation_id`);--> statement-breakpoint
DROP INDEX `users_access_sub_unique`;--> statement-breakpoint
ALTER TABLE `users` ADD `access_issuer` text DEFAULT 'urn:simplerepos:legacy-unverified' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `users_identity` ON `users` (`access_issuer`,`access_sub`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_canonical` ON `users` (lower("username"));--> statement-breakpoint
ALTER TABLE `repos` ADD `request_key` text;--> statement-breakpoint
ALTER TABLE `repos` ADD `default_branch` text;--> statement-breakpoint
CREATE UNIQUE INDEX `repos_owner_name_canonical` ON `repos` (`owner_id`,lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX `repos_request` ON `repos` (`owner_id`,`request_key`);--> statement-breakpoint
ALTER TABLE `sessions` ADD `user_id` text REFERENCES users(id);--> statement-breakpoint
ALTER TABLE `sessions` ADD `revoked_at` integer;--> statement-breakpoint
ALTER TABLE `tokens` ADD `request_key` text;--> statement-breakpoint
ALTER TABLE `tokens` ADD `revoked_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `tokens_request` ON `tokens` (`user_id`,`request_key`);