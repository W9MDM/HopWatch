-- What MeshCore stations say about themselves on meshcore/<region>/<key>/status: battery, noise floor,
-- uptime, air time. Kept apart from mc_observer, which only lists stations that heard a packet.

-- The latest report per station.
CREATE TABLE IF NOT EXISTS mc_station_status (
  pubkey           CHAR(64)      NOT NULL,
  name             VARCHAR(80)   NULL,
  region           VARCHAR(16)   NULL,
  model            VARCHAR(64)   NULL,
  reported_at      DATETIME(3)   NOT NULL,
  uptime_s         INT UNSIGNED  NULL,
  battery_mv       INT UNSIGNED  NULL,
  noise_floor_dbm  FLOAT         NULL,
  queue_len        INT UNSIGNED  NULL,
  PRIMARY KEY (pubkey)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- History for the charts. Air time and receive errors are the change since the previous report, NULL
-- on the first one and after a restart, the same rule as mc_repeater_sample.
CREATE TABLE IF NOT EXISTS mc_station_sample (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  pubkey           CHAR(64)        NOT NULL,
  sampled_at       DATETIME(3)     NOT NULL,
  battery_mv       INT UNSIGNED    NULL,
  noise_floor_dbm  FLOAT           NULL,
  tx_air_pct       FLOAT           NULL,
  rx_air_pct       FLOAT           NULL,
  error_delta      INT UNSIGNED    NULL,
  PRIMARY KEY (id),
  KEY ix_station_time (pubkey, sampled_at),
  KEY ix_time (sampled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
