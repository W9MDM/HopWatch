-- Mesh resilience snapshots (/graph/resilience). The worker builds the zero-hop RF link graph
-- (direct receptions + NeighborInfo) and stores one row per run: summary numbers, the ranked
-- critical relays, the failure-simulation curves and (later) sub-mesh clusters, as JSON. Derived
-- data in its own table (Rule 8); the worker keeps only the most recent snapshots.
CREATE TABLE mesh_resilience (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  computed_at  DATETIME(3)     NOT NULL,
  window_days  SMALLINT UNSIGNED NOT NULL,
  nodes        INT UNSIGNED    NOT NULL,
  edges        INT UNSIGNED    NOT NULL,
  components   INT UNSIGNED    NOT NULL,
  largest      INT UNSIGNED    NOT NULL,
  cut_nodes    INT UNSIGNED    NOT NULL,
  critical     MEDIUMTEXT      NOT NULL,
  curves       MEDIUMTEXT      NOT NULL,
  extra        MEDIUMTEXT      NULL,
  PRIMARY KEY (id),
  KEY ix_time (computed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
