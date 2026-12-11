-- Notifications macOS retirées : leur réglage n'a plus d'effet.
DELETE FROM `setting` WHERE `key` = 'notifications';
