-- Attached MeshCore repeaters: OpenHop repeaters HopWatch polls read-only over the network (a VPN
-- address, usually) for health. Separate from mc_node, which is what the mesh says about a node; this
-- is what the repeater says about itself.

-- One row per repeater an admin attached. token_enc is AES-256-GCM (src/lib/secrets.ts), never plaintext.
CREATE TABLE IF NOT EXISTS mc_repeater (
  id          VARCHAR(40)   NOT NULL,
  name        VARCHAR(80)   NOT NULL,
  base_url    VARCHAR(255)  NOT NULL,
  token_enc   TEXT          NOT NULL,
  enabled     TINYINT(1)    NOT NULL DEFAULT 1,
  updated_at  DATETIME(3)   NOT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Current state. snapshot holds only the fields src/meshcore/openhop.ts picks out of the reply: the
-- raw reply carries the repeater's whole config, including MQTT credentials, and is never stored.
CREATE TABLE IF NOT EXISTS mc_repeater_status (
  repeater_id   VARCHAR(40)   NOT NULL,
  state         ENUM('unknown','up','down','auth') NOT NULL DEFAULT 'unknown',
  state_since   DATETIME(3)   NOT NULL,
  last_poll_at  DATETIME(3)   NULL,
  last_ok_at    DATETIME(3)   NULL,
  fail_count    INT UNSIGNED  NOT NULL DEFAULT 0,
  last_error    VARCHAR(255)  NULL,
  snapshot      JSON          NULL,
  PRIMARY KEY (repeater_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per successful poll. Counters are stored as the change since the previous poll (NULL on the
-- first poll and after a restart), so sums over a window are right across restarts.
CREATE TABLE IF NOT EXISTS mc_repeater_sample (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  repeater_id      VARCHAR(40)     NOT NULL,
  sampled_at       DATETIME(3)     NOT NULL,
  noise_floor_dbm  FLOAT           NULL,
  tx_air_pct       FLOAT           NULL,
  rx_air_pct       FLOAT           NULL,
  rx_delta         INT UNSIGNED    NULL,
  rx_per_hour      FLOAT           NULL,
  forwarded_delta  INT UNSIGNED    NULL,
  dropped_delta    INT UNSIGNED    NULL,
  crc_error_delta  INT UNSIGNED    NULL,
  cpu_pct          FLOAT           NULL,
  mem_pct          FLOAT           NULL,
  disk_pct         FLOAT           NULL,
  temp_c           FLOAT           NULL,
  neighbor_count   INT UNSIGNED    NULL,
  PRIMARY KEY (id),
  KEY ix_repeater_time (repeater_id, sampled_at),
  KEY ix_time (sampled_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Nodes the repeater hears with no relay in between. Only these have a meaningful signal reading: for
-- a relayed advert the RSSI and SNR describe the last hop, not the sender (Rule 4).
CREATE TABLE IF NOT EXISTS mc_repeater_neighbor (
  repeater_id   VARCHAR(40)   NOT NULL,
  pubkey        CHAR(64)      NOT NULL,
  name          VARCHAR(80)   NULL,
  kind          VARCHAR(24)   NULL,
  rssi          SMALLINT      NULL,
  snr           FLOAT         NULL,
  advert_count  INT UNSIGNED  NULL,
  first_seen    DATETIME(3)   NULL,
  last_seen     DATETIME(3)   NULL,
  PRIMARY KEY (repeater_id, pubkey)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Things that happened: went quiet, came back, rebooted, repeater software restarted, token refused.
CREATE TABLE IF NOT EXISTS mc_repeater_event (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  repeater_id  VARCHAR(40)     NOT NULL,
  at           DATETIME(3)     NOT NULL,
  kind         ENUM('down','up','reboot','restart','auth') NOT NULL,
  detail       VARCHAR(255)    NOT NULL,
  alerted      TINYINT(1)      NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY ix_repeater_at (repeater_id, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
