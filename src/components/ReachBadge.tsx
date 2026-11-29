import Link from "next/link";

// "Heard by N gateways (D direct)" for one message, linking to the packet's reception list + map.
// Plain component (no hooks) so both server pages and the client live feed can render it.
export function ReachBadge({ packetId, reach }: { packetId: number | null; reach: { gateways: number; direct: number } | null }) {
  if (packetId == null || !reach || reach.gateways === 0) return null;
  const title = `Heard by ${reach.gateways} gateway${reach.gateways === 1 ? "" : "s"}, ${reach.direct} direct (zero-hop). Click for the reception map.`;
  return (
    <Link
      href={`/packets/${packetId}`}
      title={title}
      className="inline-flex flex-none items-center gap-1 rounded border border-line px-1.5 text-[10px] tabular-nums text-ink-mute hover:border-accent hover:text-ink"
    >
      <span aria-hidden>📡</span>
      {reach.gateways}
      {reach.direct > 0 && <span className="text-ok">/{reach.direct}</span>}
    </Link>
  );
}
