-- Every proactive TX job dedups or rate-limits on tx_outbox.created_by (auto-welcome, auto-responder
-- cooldown, auto-traceroute cadence, automations, spam nudge), several of them every 10 s worker
-- tick, and there was no index on it: each of those queries scanned the whole outbox.
ALTER TABLE tx_outbox ADD KEY ix_created_by (created_by, created_at);
