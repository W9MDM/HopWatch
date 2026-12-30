-- Adverts sent on a direct route are zero-hop adverts, heard straight from the sender. They were saved
-- with an unknown relay count, which kept those links off the Links page.
UPDATE mc_reception r JOIN mc_packet p ON p.id = r.packet_id
   SET r.hops = 0 WHERE r.hops IS NULL AND r.route_type IN (2, 3) AND p.payload_type = 4;
