-- Admin-pinned node positions. Some radios report a wrong or deliberately coarse location
-- (map-report precision, a stale fixed position, a node that never sends one), and an admin
-- who knows where the node really is can pin it here.
--
-- The pinned coordinates are also written into node_positions with source='override', so every
-- existing reader (maps, coverage, link budget, records, estimation, geofence) uses them with no
-- query changes. Ingest never overwrites a node_positions row whose source is 'override'.
--
-- reported_* keeps the radio's own latest reported position while the pin is active (ingest
-- refreshes it), so the node page can show both and clearing the pin restores what the radio
-- last said instead of dropping the node off the map.
CREATE TABLE IF NOT EXISTS node_position_override (
  node_id             INT UNSIGNED     NOT NULL,
  latitude            DOUBLE           NOT NULL,
  longitude           DOUBLE           NOT NULL,
  altitude_m          DOUBLE           NULL,
  note                VARCHAR(200)     NULL,
  set_by              VARCHAR(64)      NOT NULL,
  set_at              DATETIME(3)      NOT NULL,
  reported_latitude   DOUBLE           NULL,
  reported_longitude  DOUBLE           NULL,
  reported_altitude_m DOUBLE           NULL,
  reported_precision  TINYINT UNSIGNED NULL,
  reported_source     VARCHAR(32)      NULL,
  reported_at         DATETIME(3)      NULL,
  PRIMARY KEY (node_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
