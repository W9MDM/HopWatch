-- The stored clearances for candidate tower links left out the Earth's curve, so long links looked
-- clearer than they are (by about 13 m at 30 km). They are derived from cached elevations: clear them and
-- the worker works them out again within a minute or so of starting.
DELETE FROM meshcore_link;
