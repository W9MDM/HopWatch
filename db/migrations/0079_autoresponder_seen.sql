-- Text messages the auto-responder has already evaluated. It re-reads the last 5 minutes of text on
-- every 10 s tick, and its only dedup was the per-sender cooldown, so a message whose gateway clock
-- ran ahead stayed in the window past the cooldown and was answered again (23 repeat replies on RF
-- in 30 days on the reference install). Each message is now evaluated once. Pruned after a day.
CREATE TABLE autoresponder_seen (
  text_message_id BIGINT UNSIGNED NOT NULL,
  seen_at         DATETIME(3)     NOT NULL,
  PRIMARY KEY (text_message_id),
  KEY ix_seen (seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
