CREATE INDEX `component_scan_idx` ON `component` (`scan_id`);--> statement-breakpoint
CREATE INDEX `http_check_site_idx` ON `http_check` (`site_id`,`id`);--> statement-breakpoint
CREATE INDEX `http_check_scan_idx` ON `http_check` (`scan_id`);--> statement-breakpoint
CREATE INDEX `pagespeed_run_site_idx` ON `pagespeed_run` (`site_id`,`id`);--> statement-breakpoint
CREATE INDEX `scan_site_idx` ON `scan` (`site_id`,`id`);