-- Some stations report time in whole seconds, and copies of one packet often arrive by different routes
-- within the same second. Without the path in the key those were taken for one copy and dropped.
ALTER TABLE mc_reception DROP KEY uq_copy, ADD UNIQUE KEY uq_copy (packet_id, observer_pubkey, heard_at, path);
