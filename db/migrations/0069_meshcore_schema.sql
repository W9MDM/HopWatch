-- MeshCore subsystem Phase 1 schema. Parallel to the Meshtastic packet/reception model
-- (receptions, not packets per Rule 4), but with its own tables under the mc_ prefix.
-- See docs/meshcore.md for the design. These tables stay empty unless an admin enables
-- MeshCore in /admin/meshcore; a fresh install with meshcore.enabled=false uses none of
-- them.
--
-- Conventions follow 0001_init.sql: UTC DATETIME(3), InnoDB utf8mb4, partitioned tables
-- include the partition column in every unique key, no cross-table foreign keys.
-- Pubkeys are stored as 64-char lowercase hex (MeshCore uses 32-byte ed25519 keys).

-- One MeshCore node, identified by its ed25519 public key.
-- Position has provenance so an estimated location never silently overrides a reported one.
CREATE TABLE IF NOT EXISTS mc_node (
  pubkey           VARCHAR(64)      NOT NULL,
  name             VARCHAR(80)      NULL,
  role             VARCHAR(24)      NULL,
  lat              DOUBLE           NULL,
  lon              DOUBLE           NULL,
  position_source  ENUM('reported','estimated','manual','corescope') NULL,
  first_seen       DATETIME(3)      NOT NULL,
  last_heard       DATETIME(3)      NOT NULL,
  source           ENUM('corescope','mqtt','bridge') NOT NULL,
  advert_count     INT UNSIGNED     NOT NULL DEFAULT 0,
  region           VARCHAR(16)      NULL,
  battery_mv       INT UNSIGNED     NULL,
  temperature_c    FLOAT            NULL,
  raw_json         JSON             NULL,
  PRIMARY KEY (pubkey),
  KEY ix_last_heard (last_heard),
  KEY ix_role (role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One logical MeshCore packet (deduped across gateway uplinks the way Meshtastic packets are).
-- packet_id is the MeshCore on-wire packet id; sender_pubkey is the originator.
CREATE TABLE IF NOT EXISTS mc_packet (
  id               BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  first_seen_at    DATETIME(3)      NOT NULL,
  packet_id        VARCHAR(32)      NOT NULL,
  sender_pubkey    VARCHAR(64)      NOT NULL,
  kind             VARCHAR(24)      NOT NULL,
  hop_limit        TINYINT UNSIGNED NULL,
  reception_count  INT UNSIGNED     NOT NULL DEFAULT 0,
  source_broker_id VARCHAR(64)      NULL,
  raw_bytes        VARBINARY(1024)  NULL,
  PRIMARY KEY (id, first_seen_at),
  UNIQUE KEY uq_dedup (sender_pubkey, packet_id, first_seen_at),
  KEY ix_sender_time (sender_pubkey, first_seen_at),
  KEY ix_kind_time (kind, first_seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
PARTITION BY RANGE COLUMNS (first_seen_at) (
  PARTITION pmin VALUES LESS THAN ('2020-01-01 00:00:00'),
  PARTITION pmax VALUES LESS THAN (MAXVALUE)
);

-- One gateway copy of a MeshCore packet. The partition column is rx_time to mirror the
-- Meshtastic receptions table; joins to mc_reception from mc_packet must carry rx_time or
-- they full-scan (see memory: partition-key joins).
CREATE TABLE IF NOT EXISTS mc_reception (
  id                   BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  rx_time              DATETIME(3)      NOT NULL,
  received_at          DATETIME(3)      NOT NULL,
  packet_id            BIGINT UNSIGNED  NOT NULL,
  packet_first_seen_at DATETIME(3)      NOT NULL,
  rx_gateway_pubkey    VARCHAR(64)      NOT NULL,
  sender_pubkey        VARCHAR(64)      NOT NULL,
  rssi                 SMALLINT         NULL,
  snr                  FLOAT            NULL,
  hops                 TINYINT UNSIGNED NULL,
  transport            ENUM('rf_direct','rf_relayed','mqtt','corescope') NOT NULL,
  broker_id            VARCHAR(64)      NULL,
  PRIMARY KEY (id, rx_time),
  UNIQUE KEY uq_rx (packet_id, rx_gateway_pubkey, rx_time),
  KEY ix_gateway_time (rx_gateway_pubkey, rx_time),
  KEY ix_sender_time (sender_pubkey, rx_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
PARTITION BY RANGE COLUMNS (rx_time) (
  PARTITION pmin VALUES LESS THAN ('2020-01-01 00:00:00'),
  PARTITION pmax VALUES LESS THAN (MAXVALUE)
);

-- Configured MeshCore brokers (HopWatch, ChiMesh, OKIMesh, any peer). Settings-in-DB
-- per Rule 1: managed through /admin/meshcore, auth encrypted per Rule 6.
-- kind lets the UI label a row without the operator having to know it is MQTT or REST.
CREATE TABLE IF NOT EXISTS mc_broker (
  id               VARCHAR(64)      NOT NULL,
  name             VARCHAR(80)      NOT NULL,
  kind             ENUM('local','corescope','mqtt','chimesh','okimesh','peer') NOT NULL,
  host             VARCHAR(255)     NOT NULL,
  port             INT UNSIGNED     NOT NULL,
  tls              TINYINT(1)       NOT NULL DEFAULT 0,
  topic_prefix     VARCHAR(255)     NULL,
  auth_encrypted   TEXT             NULL,
  armed            TINYINT(1)       NOT NULL DEFAULT 0,
  enabled          TINYINT(1)       NOT NULL DEFAULT 1,
  last_status      VARCHAR(255)     NULL,
  last_status_at   DATETIME(3)      NULL,
  created_at       DATETIME(3)      NOT NULL,
  PRIMARY KEY (id),
  KEY ix_kind (kind)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
