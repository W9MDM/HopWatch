-- Clear stored positions that are not real coordinates: out of WGS84 range, or the (0,0) no-fix
-- placeholder. Ingest now refuses these (isPlausibleLatLon in src/lib/geo.ts) because one
-- out-of-range value makes maplibre throw and blanks /map for every visitor, and (0,0) draws a
-- cluster of nodes in the Gulf of Guinea. This removes the ones stored before that check existed.
-- Admin pins (source = 'override') are left alone: an admin placed them deliberately.
DELETE FROM node_positions
 WHERE source <> 'override'
   AND ((latitude = 0 AND longitude = 0)
        OR latitude NOT BETWEEN -90 AND 90
        OR longitude NOT BETWEEN -180 AND 180);

UPDATE mc_node SET lat = NULL, lon = NULL, position_source = NULL
 WHERE (lat = 0 AND lon = 0)
    OR lat NOT BETWEEN -90 AND 90
    OR lon NOT BETWEEN -180 AND 180;
