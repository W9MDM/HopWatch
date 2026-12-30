-- Ground profile between a MeshCore station and a radio it hears, for predicting the link. Derived data
-- in its own table (Rule 8). Only the terrain is kept: the prediction is worked out from it on read, so
-- changing the antenna or power settings needs no new lookups. path_key covers both positions, so a
-- profile is redone when either end moves.
CREATE TABLE IF NOT EXISTS mc_link_profile (
  station       CHAR(64)     NOT NULL,
  radio         CHAR(64)     NOT NULL,
  path_key      CHAR(16)     NOT NULL,
  distance_km   DOUBLE       NOT NULL,
  ground_m      JSON         NOT NULL,
  computed_at   DATETIME(3)  NOT NULL,
  PRIMARY KEY (station, radio)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
