-- Mobility becomes incremental. The worker re-aggregated every node_position_events row (1M+, 17 s)
-- twice an hour; count and the lat/lon bounds are mergeable, so it now folds only events newer than
-- a watermark (app_setting 'mobility_event_watermark') into these running bounds. The first run
-- after this migration rebuilds them from the whole table once.
ALTER TABLE node_mobility
  ADD COLUMN min_lat DOUBLE NULL,
  ADD COLUMN max_lat DOUBLE NULL,
  ADD COLUMN min_lon DOUBLE NULL,
  ADD COLUMN max_lon DOUBLE NULL;
