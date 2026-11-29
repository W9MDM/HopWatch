-- Message reachability (/messages/reach). For every text broadcast, once its receptions have
-- settled, the worker records how many distinct RF gateways heard it and which ones. Derived data
-- in its own tables (Rule 8); text_message and receptions are never modified. Pruned with the other
-- event tables by retention.event_history_days.
CREATE TABLE message_reach (
  text_message_id BIGINT UNSIGNED  NOT NULL,
  observed_at     DATETIME(3)      NOT NULL,
  from_node_id    INT UNSIGNED     NOT NULL,
  channel_id      VARCHAR(64)      NULL,
  gateways        SMALLINT UNSIGNED NOT NULL,
  direct          SMALLINT UNSIGNED NOT NULL,
  computed_at     DATETIME(3)      NOT NULL,
  PRIMARY KEY (text_message_id),
  KEY ix_time (observed_at),
  KEY ix_from_time (from_node_id, observed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE message_reach_gateway (
  text_message_id BIGINT UNSIGNED NOT NULL,
  gateway_id      INT UNSIGNED    NOT NULL,
  direct          TINYINT(1)      NOT NULL,
  observed_at     DATETIME(3)     NOT NULL,
  PRIMARY KEY (text_message_id, gateway_id),
  KEY ix_gw_time (gateway_id, observed_at),
  KEY ix_time (observed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
