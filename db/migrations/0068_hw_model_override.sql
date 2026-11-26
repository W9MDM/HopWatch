-- Admin hardware-model override. Some radios report a model that hides what they really are
-- (meshtasticd on a Raspberry Pi in a Station G3 enclosure reports PORTDUINO), so an admin can
-- set the model that maps, filters and analytics should show.
--
-- nodes.hw_model stays the effective value every reader already uses. While an override is set,
-- ingest stops writing hw_model and records the radio's own report in hw_model_reported instead,
-- so the node page can show both and clearing the override restores what the radio says.
ALTER TABLE nodes
  ADD COLUMN hw_model_override    VARCHAR(64) NULL,
  ADD COLUMN hw_model_reported    VARCHAR(64) NULL,
  ADD COLUMN hw_model_override_by VARCHAR(64) NULL,
  ADD COLUMN hw_model_override_at DATETIME(3) NULL
