-- /wardrive reads coverage_sample by (hops, sample_time) in signal mode and by sample_time alone in
-- reach mode, grouping on rounded lat/lon. With only ix_time it fetched every row of the window
-- through the clustered index (666k rows, about 1.6s on the reference install). These two covering
-- indexes answer both modes from the index alone (signal about 7x faster, reach about 3x).
-- ix_reach keeps sample_time as its leading column, so the retention age DELETE still uses it.
-- ix_geo was never used by any query.
ALTER TABLE coverage_sample
  DROP KEY ix_geo,
  DROP KEY ix_time,
  ADD KEY ix_signal (hops, sample_time, latitude, longitude, rx_snr, rx_rssi, gateway_id, channel_id),
  ADD KEY ix_reach (sample_time, latitude, longitude, hops, channel_id);
