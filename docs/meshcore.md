# MeshCore subsystem

HopWatch is a Meshtastic observatory first. This doc covers the opt-in MeshCore
subsystem: a second mesh network, ingested in parallel and overlaid on the same
map, with its own schema and its own RBAC module so an operator can run one, the
other, or both.

The subsystem is off by default. Nothing in this doc changes anything for an
install that leaves `meshcore.enabled` at its default of `false`.

## Posture

- **Passive by default.** MeshCore ingest is read-only. Same rule as Meshtastic:
  nothing transmits unless an admin opts in and arms the transmit path (Phase 3).
- **No RF.** HopWatch has no MeshCore radio of its own. The announcement in
  Phase 3 is MQTT-only: a NodeInfo-equivalent published to each configured
  broker so HopWatch appears as "HopWatch Ingest" (name configurable) on their
  maps. Spoofing is
  still forbidden (Rule 2); the announce speaks only for HopWatch itself.
- **Receptions, not packets** (Rule 4) applies the same way: a MeshCore advert
  heard by N uplinks is one `mc_packet` row plus N `mc_reception` rows.

## Data sources

MeshCore nodes reach HopWatch through three sources, in order of priority:

1. **CoreScope REST** (Phase 1). The CoreScope container already runs on the
   HopWatch box at `127.0.0.1:3200` and sees the local meshpi2 observer. Its
   `/api/nodes` endpoint is polled by the worker and upserted into `mc_node`.
   This is the fastest path to a working overlay and needs no new broker
   plumbing. It is a derived-data source: `mc_node.source = 'corescope'`.
2. **MeshCore MQTT ingest** (Phase 2). Native MQTT subscription to MeshCore
   brokers. Each broker is a row in `mc_broker` (encrypted pubkey auth per the
   MeshCore reference implementations: DutchMeshCore, jmead, michaelhart). The
   topic shape is documented when meshpi2 begins uplinking; until then the
   parser lives in `src/meshcore/topic.ts` as a stub with TODOs pointing at the
   reference projects.
3. **Peer network bridges** (Phase 2, same mechanism). ChiMesh and OKIMesh are
   additional `mc_broker` rows once their endpoints and pubkey auth are known.
   The architecture treats them as peers, not uplinks: HopWatch reads their
   adverts, may publish its own ingest-identity NodeInfo back to them if
   armed, and never republishes one broker's packets to another unless an
   operator arms an explicit MeshCore bridge rule (same model as the Meshtastic
   MQTT bridge in docs/bridge.md).

## Attached repeaters

HopWatch can watch your own repeaters directly, not just what the mesh says about them. It works with
repeaters that run [OpenHop](https://docs.openhop.dev), such as a Station G3 with a Raspberry Pi.

1. Make sure the HopWatch server can reach the repeater's OpenHop dashboard, usually over a VPN.
2. In that dashboard, open **Configuration**, **API Tokens** and create a token.
3. In HopWatch, open `/admin/settings`, MeshCore row, **Attached repeaters**, then **Add repeater**.
   Enter a name, the dashboard's address (`http://100.64.0.10:8000`) and the token, and use
   **Test connection** before saving.
4. For alerts, set a target under HopWatch, **Notifications**, **Operational alerts**.

What it does with them:

- The worker asks for `/api/stats` and `/api/hardware_stats` every `meshcore.repeaters.poll_seconds`.
  Those two GETs are the only calls `src/meshcore/openhop.ts` can make. OpenHop tokens have no
  read-only scope, so this limit is HopWatch's own; controlling a repeater is not supported.
- The reply contains the repeater's whole configuration, including MQTT passwords, and its exact
  location. HopWatch picks out the health fields by name and drops the rest. The raw reply is never
  stored or logged.
- The token is encrypted at rest, never returned by the API, and only sent to the address it was
  entered for: changing the address means entering the token again.
- "Not answering" means HopWatch could not reach it. The radio may still be working behind a dead VPN.
- A reboot and an OpenHop restart are told apart by comparing both uptimes with the time since the
  last check.
- Only nodes heard with no relay in between are listed as neighbors, because the signal of a relayed
  advert describes the last hop, not the sender (Rule 4).

## Packets heard

With `meshcore.ingest.store_packets` on, HopWatch saves which station heard each packet and how well.
The rules are in `src/meshcore/reception.ts`:

- **Only what was heard over the air.** Stations also publish what they send: some as `direction: tx`,
  OpenHop as `rx` with a signal of 0. Both are skipped.
- **The signal belongs to the last relay,** or to the sender if there was none. It is saved as `via_hash`,
  the first 1 to 3 bytes of that relay's key. A name is shown only when one known repeater matches.
- **Relays are known for flood packets and zero-hop adverts only.** On other direct routes the path lists the
  hops still to come.
- **The sender is known for adverts only,** and only when the signature checks out.
- **Contents are never saved,** encrypted or not.
- A station's clock is used when it is within 10 minutes of ours, otherwise the arrival time is.

## Station reports

Stations also publish how they are doing on `meshcore/<region>/<key>/status`. HopWatch saves battery, noise floor,
uptime, air time and receive errors (`src/meshcore/stationstatus.ts`), at most one report per station every 30 seconds:

- **Retained reports are skipped.** The broker replays each station's last one on connect, however old it is.
- Times are when the report arrived, not the station's clock.
- Air time and errors are the change since the previous report, unknown on the first one and after a restart.

## Dashboard

`/meshcore/dashboard` (`src/db/mcdashboard.ts`) puts the attached repeaters and the MQTT feed on one screen:

- **New to our stations** is when one of our stations first heard the node's advert. **New on all networks** is the
  earliest time any followed CoreScope lists. A node's own clock is only used when nothing else has seen it.
- An attached repeater that also reports over MQTT is one radio: same color, and charted from its own API.
- The first six radios are charted. The rest are in the tables: more lines than that cannot be told apart.
- Everyone who can open the page sees CPU, memory and disk use. Addresses, error text, software version and radio
  setup are never sent.

## Links

`/meshcore/links` groups saved receptions by station and by the radio whose signal was measured
(`src/meshcore/links.ts`):

- A relay is named, and its short and long hashes are joined, only when one known repeater matches.
- One-byte hashes are shared by many nodes, so they are listed apart with a likely name and never added in.
- Quality compares average SNR with the weakest a radio can decode at SF7, -7.5 dB: strong is 10 dB or
  more above it, fair is 4 to 10, at the edge is less.
- Better or worse compares the last 7 days with the 7 before. It needs 20 packets in each and a change of
  at least 2 dB.
- Predictions (`src/meshcore/predict.ts`) are free-space loss plus ITU-R P.526 Bullington diffraction over
  the USGS ground profile on a 4/3-radius Earth. Both ends are assumed to match `meshcore.predict.*`.
  Buildings, trees and weather are ignored, and scatter or ducting can beat it on long paths, so only gaps
  over 10 dB are called better or worse.
- Packets too weak to decode are never seen, so a poor link's average looks better than it is.

## Schema

All MeshCore tables are prefixed `mc_` and live in their own migration
(`db/migrations/0069_meshcore_schema.sql`). They never share a row with
Meshtastic tables; the map joins them at query time via a union view.

- `mc_node`  (pubkey PK, name, role, lat/lon with provenance, first_seen,
  last_heard, source enum)
- `mc_packet` (one row per packet, keyed by MeshCore's own packet hash), `mc_reception` (one row per copy a
  station heard) and `mc_observer` (the stations). Migrations 0083, 0084
- `mc_repeater` (attached repeaters: name, address, encrypted token), with `mc_repeater_status`,
  `mc_repeater_sample`, `mc_repeater_neighbor` and `mc_repeater_event` (migration 0082)
- `mc_station_status` and `mc_station_sample`: what stations report about themselves (migration 0088)
- `mc_broker` (id, name, kind enum {local, corescope, mqtt, chimesh, okimesh,
  peer}, host, port, tls, encrypted auth blob, armed, created_at)

These are not partitioned: MeshCore is quiet enough that an indexed delete by age is enough.

## Settings (DB only, per Rule 1)

Added to `src/config/schema.ts`:

```
meshcore: {
  enabled: boolean (default false),
  corescope: {
    enabled: boolean (default false),
    url: string (default "http://127.0.0.1:3200"),
    poll_seconds: integer (default 30),
  },
  announce: {
    enabled: boolean (default false),
    armed: boolean (default false),
    name: string (default "HopWatch Ingest"),
    interval_seconds: integer (default 300),
  },
  bridge: {
    enabled: boolean (default false),
    armed: boolean (default false),
  },
}
```

Broker auth secrets are stored in `mc_broker.auth_encrypted` (AES-256-GCM via
`src/lib/secrets.ts`); never returned by the admin API. Dotted paths go into
`SECRET_PATHS`.

Everything above is editable at `/admin/meshcore`. No new env vars (Rule 1).

## RBAC

New module key `meshcore` (category: `rf`), paths `["/meshcore", "/mesh-core-maybe", "/corescope"]`. Anonymous
read is per-module (as with `link-budget`): operators can keep MeshCore
visible to visitors or hide it until a role is granted. Admin control for
brokers, bridge, and announce lives under the existing `admin` module.

## Map UI (Rule 9)

The existing single-network controls row grows one group:

```
Networks: [x] Meshtastic  [x] MeshCore
```

Both on by default when `meshcore.enabled` is true. Icons use **shape per
network, color per hop**:

- Meshtastic nodes stay circles (no visual change for current users).
- MeshCore nodes render as hexagons on the same 0 to 7+ hop color scale.
- Estimated-position nodes stay dashed for both networks.

The map legend gains one row above the hop ring:

```
Shape:  o Meshtastic    hex MeshCore
```

Popups reuse `.hw-popup` with the same themed card. The MeshCore popup header
shows the pubkey (abbreviated) and role; Meshtastic popups are unchanged.

Shared localStorage keys add:

- `hopwatch_map_show_meshtastic`
- `hopwatch_map_show_meshcore`

## API

- `GET /api/v1/mc/nodes` returns MeshCore nodes (public read, gated by the
  `meshcore` module). Shape mirrors `/api/v1/nodes` where fields overlap, with
  `network: "meshcore"` and `pubkey` instead of numeric node id.
- `GET /api/v1/mc/repeaters` and `GET /api/v1/mc/repeaters/:id?hours=` return the health of the
  attached repeaters (public read, `meshcore` module), without addresses, errors or radio setup.
- `GET /api/v1/mc/dashboard?hours=&scope=` returns everything on the dashboard (public read, `meshcore` module).
- `GET/POST/DELETE /api/v1/admin/meshcore/repeaters` manages them. POST takes `action`: `save`,
  `test` or `settings`.
- `GET /api/v1/admin/meshcore` returns the full `meshcore.*` config (secrets
  reported as `has_auth: true/false`).
- `POST /api/v1/admin/meshcore` persists via `saveOverrides` + `bumpRev`
  (identical pattern to `/api/v1/admin/notifications`).
- `GET/POST/DELETE /api/v1/admin/meshcore/broker[/:id]` manages broker rows.

## Phase plan

- **Phase 1a (shipped):** schema, settings, RBAC module, design doc. No
  running code; `meshcore.enabled=false` by default.
- **Phase 1b (shipped):** CoreScope REST worker poller filling `mc_node`,
  public `GET /api/v1/mc/nodes` API, admin MeshCore tab in `/admin/settings`
  with master switch + CoreScope target + announce identity fields. The
  announce still does not transmit; Phase 3 ships the publisher. The poller
  now takes a **list of sources** (`meshcore.corescope.sources[]`), each with
  an id slug, display name, URL, and enabled flag. Every row stored by a
  given source carries that id in `mc_node.source_id`, so a peer CoreScope
  (ChiMesh, OKIMesh) contributes its own `(pubkey, source_id)` row rather
  than overwriting the local one. An empty sources list falls back to the
  legacy single `corescope.url` as `id=local`.
- **Phase 1c (shipped):** map overlay on `/map`. `MeshMap` takes an optional
  `meshcoreNodes` prop (nodes with GPS positions from `mc_node`) and renders
  each as an orange hexagon with a MeshCore-labelled popup. A `MeshCore (N)`
  checkbox joins the existing control row (shown only when the server supplies
  MeshCore nodes, so a Meshtastic-only install sees no extra chrome). The map
  now renders when either network has nodes; "no node positions" only appears
  when both are empty. Hexagon is fixed orange rather than the hop colour scale
  because MeshCore adverts carry no hop count.
- **Phase 2 (shipped):** native MeshCore MQTT subscriber in
  `src/worker/meshcoreingest.ts`. Connects to a configured broker, subscribes
  to `meshcore/#`, decodes Dutch-MeshCore JSON envelopes (`origin`, `origin_id`,
  `raw`/`data` hex, `SNR`, `RSSI`, ...), parses the inner MeshCore packet,
  verifies the ed25519 signature on ADVERTs, and upserts `mc_node` rows with
  `source=mqtt`. Idempotent and reader-only. Point `meshcore.ingest.broker_url`
  at a peer MeshCore broker (ChiMesh, OKIMesh, DutchMeshCore, ...) to federate
  their nodes. Parser lives in `src/meshcore/parse.ts` as the exact inverse of
  the composer in `src/meshcore/advert.ts`. Round-trip tests
  (`test/meshcore-parse.test.ts`) verify compose-then-parse symmetry.
- **Phase 3 (shipped):** signed ed25519 MeshCore ADVERT composer, keypair in
  `mc_identity` (private seed AES-256-GCM encrypted at rest per Rule 6), and a
  publisher that writes the raw advert bytes to a configured MQTT broker. Three
  gates in series: `announce.enabled` schedules the job, `announce.armed`
  permits real publishes, `announce.dry_run` (default on) composes and logs but
  does not publish. An un-armed announce is always dry-run. Every attempt
  (sent, dry_run, error) is recorded in `mc_announce_log` with the broker URL,
  topic, packet size, and any error. Admin UI in `/admin/settings -> MeshCore`
  surfaces the current public key, a Regenerate keypair button, a Send test
  announce now button, and the last 10 log rows. No RF path; the ADVERT is
  always signed by HopWatch's own key (no spoofing). The ADVERT follows the
  official MeshCore payload layout at https://docs.meshcore.io/payloads/
  (pubkey 32 + timestamp u32 LE + ed25519 signature 64 + appdata), wrapped as
  a FLOOD ADVERT packet (header 0x11, byte 1 = path_len 0x80: the top two bits
  are the path hash size minus 1, so 3-byte hashes, and the low six bits the hop
  count, 0; MeshCore `Packet::readFrom`). The receive side skips
  `hop_count * hash_size` path bytes on every route, so adverts that arrive after
  one or more relays still verify. The MQTT
  envelope is JSON in the Dutch-MeshCore convention (`origin`, `origin_id`,
  `timestamp`, `type`, `direction`, `raw` hex, plus SNR/RSSI/score/path
  placeholders), published to `meshcore/<IATA>/<PUBKEY>/packets`.

- **Phase 4 (shipped):** attached repeaters, packets heard, links and link predictions, above.

## What this does not do

- Does not transmit over any MeshCore RF. HopWatch owns no MeshCore radio.
- Does not federate MeshCore MQTT between brokers unless a bridge rule is
  armed by an operator. Default off.
- Does not alter any Meshtastic behavior. A fresh install with
  `meshcore.enabled = false` renders exactly as before.
