-- MeshCore multi-source support: allow one mc_node row per (pubkey, source_id) so a peer
-- CoreScope (e.g. ChiMesh) can contribute rows alongside the local CoreScope without one
-- clobbering the other. source stays the high-level enum (corescope/mqtt/bridge); source_id
-- is the concrete tag an admin typed when adding the source (e.g. 'local', 'chimesh').
--
-- Existing rows are backfilled to source_id='local' before the primary key is swapped so the
-- composite stays unique. ADD/DROP PRIMARY KEY in one ALTER avoids a window with no PK.

ALTER TABLE mc_node
  ADD COLUMN source_id VARCHAR(64) NOT NULL DEFAULT 'local' AFTER source;

UPDATE mc_node SET source_id = 'local' WHERE source_id IS NULL OR source_id = '';

ALTER TABLE mc_node
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (pubkey, source_id);
