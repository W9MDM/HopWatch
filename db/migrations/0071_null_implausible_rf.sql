-- Null out garbage RF metadata from malformed uplinks (rx_snr = 1.5e26 seen 2026-11-20 from a
-- Chicago gateway). One such value overflowed the hourly rollup's DECIMAL(6,2) median cast and
-- stalled every rollup. Bounds match src/lib/rfsanity.ts; ingest now drops these at decode time.
UPDATE receptions SET rx_snr = NULL
  WHERE rx_time >= '2026-11-01 00:00:00' AND (rx_snr < -64 OR rx_snr > 64);
UPDATE coverage_sample SET rx_snr = NULL
  WHERE sample_time >= '2026-11-01 00:00:00' AND (rx_snr < -64 OR rx_snr > 64);
