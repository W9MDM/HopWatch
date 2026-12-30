// Small label saying which mesh a setting, page or card applies to. HopWatch watches two unrelated
// networks, so anything that only affects one of them says so next to its title.
export function NetworkTag({ network }: { network: "meshtastic" | "meshcore" }) {
  return (
    <span className="ml-2 inline-block rounded border border-line-strong px-1.5 py-px align-middle text-[10px] font-semibold normal-case tracking-normal text-ink-mute">
      {network === "meshtastic" ? "Meshtastic" : "MeshCore"}
    </span>
  );
}
