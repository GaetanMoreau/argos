CREATE TABLE `finding_event` (
	`scan_id` integer NOT NULL,
	`finding_id` integer NOT NULL,
	`kind` text NOT NULL,
	PRIMARY KEY(`scan_id`, `finding_id`),
	FOREIGN KEY (`scan_id`) REFERENCES `scan`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`finding_id`) REFERENCES `finding`(`id`) ON UPDATE no action ON DELETE cascade
);
