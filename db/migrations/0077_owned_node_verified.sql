-- Admin-verified ownership. Claiming a node needs no proof of control (any signed-in member can claim
-- an unclaimed node, and Discord sign-in links imported records by handle), but ownership also grants
-- the owner location pin, which moves the node on every map and feeds distance analytics. An owner
-- may pin only once an admin has verified the claim. Existing records start unverified.
ALTER TABLE owned_node ADD COLUMN owner_verified TINYINT(1) NOT NULL DEFAULT 0;
