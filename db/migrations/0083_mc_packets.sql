-- MeshCore packets and who heard them. Replaces the 0069 placeholders, which no released version ever
-- wrote to and which could not hold real traffic: they required a sender key, and MeshCore only names
-- the sender of an advert.
--
-- Not partitioned, unlike the Meshtastic hot tables: MeshCore is far quieter (hundreds of packets a
-- day per station), so an indexed delete by age is enough.
DROP TABLE IF EXISTS mc_reception;
DROP TABLE IF EXISTS mc_packet;

-- One row per logical packet. hash is MeshCore's own packet hash (Packet::calculatePacketHash), the same
-- for every copy however it was relayed. Contents are never stored, only what kind of packet it was.
CREATE TABLE mc_packet (
  id               BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  hash             CHAR(16)         NOT NULL,
  first_heard_at   DATETIME(3)      NOT NULL,
  last_heard_at    DATETIME(3)      NOT NULL,
  payload_type     TINYINT UNSIGNED NOT NULL,
  sender_pubkey    CHAR(64)         NULL,
  payload_bytes    SMALLINT UNSIGNED NOT NULL,
  reception_count  INT UNSIGNED     NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_hash (hash),
  KEY ix_last_heard (last_heard_at),
  KEY ix_sender (sender_pubkey, last_heard_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per copy a station heard over the air. A station often hears one packet several times, by
-- different routes, and each copy measures a different radio's signal, so each is kept.
-- hops and via_hash are NULL / '' when they cannot be known: see src/meshcore/reception.ts.
CREATE TABLE mc_reception (
  id               BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
  packet_id        BIGINT UNSIGNED  NOT NULL,
  heard_at         DATETIME(3)      NOT NULL,
  observer_pubkey  CHAR(64)         NOT NULL,
  rssi             SMALLINT         NOT NULL,
  snr              FLOAT            NULL,
  route_type       TINYINT UNSIGNED NOT NULL,
  hops             TINYINT UNSIGNED NULL,
  via_hash         VARCHAR(6)       NOT NULL DEFAULT '',
  path             VARCHAR(128)     NOT NULL DEFAULT '',
  path_hash_size   TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_copy (packet_id, observer_pubkey, heard_at),
  KEY ix_observer_time (observer_pubkey, heard_at),
  KEY ix_time (heard_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Stations that report what they hear.
CREATE TABLE mc_observer (
  pubkey           CHAR(64)         NOT NULL,
  name             VARCHAR(80)      NULL,
  region           VARCHAR(16)      NULL,
  first_heard_at   DATETIME(3)      NOT NULL,
  last_heard_at    DATETIME(3)      NOT NULL,
  PRIMARY KEY (pubkey)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
