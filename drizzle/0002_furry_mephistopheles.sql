CREATE TABLE `released_repository_requests` (
	`owner_id` text NOT NULL,
	`request_key` text NOT NULL,
	`repository_id` text NOT NULL,
	`artifact_name` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `request_key`),
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
