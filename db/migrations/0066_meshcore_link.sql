-- Precomputed terrain line-of-sight for candidate MeshCore backbone links (the hidden
-- /mesh-core-maybe page). Derived data per Rule 8: its own table, never merged into node tables.
-- The worker fills it; web only reads it, so a page load never waits on an elevation fetch.
--
-- clearance_base_m is the worst first-Fresnel-zone clearance along the path computed at 0 m
-- antenna height. That value is height-independent: raising both towers by H metres lifts the whole
-- line-of-sight line (and the Fresnel zone) by H, so the clearance at any equal tower height H is
-- simply clearance_base_m + H. The page colors each link green/red from that live, which is why a
-- single stored row serves every height without recompute. Only successfully sampled links are
-- stored (has_terrain true); a path whose elevation lookup failed is left out and retried.
CREATE TABLE IF NOT EXISTS meshcore_link (
  a_id             INT NOT NULL,
  b_id             INT NOT NULL,
  distance_km      DOUBLE NOT NULL,
  clearance_base_m DOUBLE NOT NULL,
  source           VARCHAR(24) NOT NULL,
  computed_at      DATETIME(3) NOT NULL,
  PRIMARY KEY (a_id, b_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
