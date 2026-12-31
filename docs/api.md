# API and metrics

How to read data out of HopWatch, and which routes can write. For what the pages do see
[features.md](features.md).

JSON API under `/api/v1`. Read endpoints (module-gated by RBAC) include `packets` (+ CSV,
`packets/:id`), `nodes` (filterable by `q`/`broker`/`channel`/`role`/`hw`/`kind`/`seen`/`pos`/
`key`/`spoof`/`sort`, paged via `limit`+`offset`, returns `total`; + CSV) / `nodes/:id`
(+ telemetry, fingerprint), `brokers` (per-broker `$SYS` client counts + observed-gateway
roster counts), `gateways/:id/heard-direct`
(+ CSV), `messages`, `map`, `livemap`, `history`, `replay`, `traceroutes`, `analytics`,
`mc/repeaters` and `mc/repeaters/:id?hours=` (health, history, direct neighbors and events of the
attached MeshCore repeaters, module `meshcore`), `mc/links?days=` (MeshCore links: who hears whom and how well), `mc/packets?limit=` (MeshCore packets heard over the air and the
stations that heard them, module `meshcore`), `mc/dashboard?hours=&scope=` (everything on the MeshCore dashboard in one reply;
`hours` is 24, 168 or 720, `scope` is `ours` or `all`, module `meshcore`), `search` (module `nodes`), `sensors` (detection/alert events, module `environment`),
`link-budget`, `los`, `propagation`, `space-weather`, `records`, `fleet`, `graph`, `matrix`,
`ghosts`, `weather`, `links/:gateway/:node`, `health`, `health-score`, `messages/thread`
(a channel's merged RX+TX chat thread), `node-rx` (live station-node RF connection state for the
navbar chip), `tx/log` (the worker's TX send-pipeline debug trace, for operators without shell
access), `presence` (POST heartbeat for the navbar "Online" viewers chip: each open tab beacons
a random per-tab id every 30s and gets back the count of tabs active in the last ~90s; denied
to callers whose role grants nothing), and `live/stream` (SSE; one connection per browser tab, shared by every live component on the
page, so a dashboard does not consume several of the browser's six per-origin connections).
When `server.auth.anonymous_read_only` is off, these reads require a signed-in session or a
bearer token; anonymous requests are denied.

Write endpoints exist behind auth: `owned/*` (node ownership, groups, shares, issues,
maintenance, and `owned/pin?num_id=` for an owner to pin their claimed node's location); `watchlist` (module-gated, per-user favorites/notes/tags) and `profile`
(session-scoped self-service prefs, Discord unlink), both of which accept POST; and, when the TX
subsystem is enabled and the caller has `can_tx`, `tx/*` (`tx/message`, `tx/traceroute`,
`tx/request`, and `tx/outbox` read/cancel). Discord OAuth login lives under `auth/discord`, and the
Discord slash-command bot's interactions webhook is the public, signature-verified
`POST /api/v1/discord/interactions` (no auth guard: each request is authenticated by its Ed25519
signature, not a session). The opt-in instance registry adds one more public, unauthenticated
endpoint, `POST /api/v1/registry/announce`: it accepts a minimal-identity heartbeat (id, name,
public URL, version) from another instance, but only when this instance is a hub
(`registry.hub.enabled`), and validates and clamps every field. Admin
endpoints live under `/api/v1/admin` and every one requires an admin session (there is no
`/api/v1/admin/settings` route; the `/admin/settings` page saves through these). They include config
(`general`, `auth`, `rf`, `ingest-status`, `automations`, `bridge`, `registry` (instance-directory
settings; `registry/instances` moderates received entries)), roles, users, brokers, forwarding,
channel-keys, mute-list, notifications, `discord-bot` (bot settings + register slash commands),
position-estimation, analytics, `meshcore/repeaters` (attached MeshCore repeaters: list, `save`, `test`, `settings`,
delete; the API token is write-only), `popup` (site popup), `tx` (settings) + tx arm/disarm + `tx/auto-responder` +
`tx/traceroute-settings`, `owned-import`, `discord-unlink`, `node/config` + `node/write`, and the
per-node `nodes/:id` review / rf-profile / ignore-position / position-override / hw-model-override mutators, `service/restart` (asks
the worker/ingest to restart via a DB request that the process acts on and systemd relaunches),
`service/update` (asks the host's hopwatch-update timer to pull the latest code, rebuild, and
restart all services; the request is a DB row the updater claims on its next ~1 min tick),
`service/update-check` (compares the running version to the latest GitHub release of
`server.updates.github_repo` and reports whether a newer one exists; read-only, never installs -
Service controls shows an "Update available" prompt from it),
`github-traffic` (GitHub repo-stats settings, write-only token, and a read-only token test),
`remote-admin` (remote-admin scanner settings + persistent administrable-node record + manual
probe/forget), `weather-alerts` (NWS alert-broadcast settings + recent-sent log + test),
`node/reconnect` (force the RF receive stream to reconnect now),
`diagnostics` (read-only 24h flow report: ingest, decode, classification and TX counts per hour,
plus the current station-node lease holder, any stored secrets the current master key cannot
decrypt, and server-computed warnings;
`?download=1` saves it as JSON to attach to a bug report), and
more). Also `/api/version`,
`/api/v1/openapi.json`, `/manifest.webmanifest` (PWA install manifest), `/opengraph-image`
(social-share preview), and `/api/metrics` (Prometheus; public by default, gate with
`server.metrics_public`, or restrict at the network
layer).

`GET /api/v1/stats` is a public, read-only JSON endpoint of the aggregate numbers shown on the
dashboard, for external pollers such as Home Assistant. It needs no auth and returns aggregates only
(`schema_version`, `generated_at`, `health`, `nodes`, `gateways`, `traffic`, `brokers`): no node
names/ids, positions, message text, public keys, or broker secrets, the same data class `/metrics`
already exposes. It is a stable contract (fields are only added, never renamed/removed, under
`schema_version`), sends `Cache-Control`/`ETag`/`Last-Modified` (supports conditional `If-None-Match`
304s), and takes `?pretty=1` for indented output. The response is cached server-side and rate-limited
per IP (429 with `Retry-After` when exceeded). It is governed by `api.public_stats` (enable, cache
seconds, per-IP rate limit) in `/admin/settings` -> General -> Public stats API; turn it off to remove
the endpoint (returns 404 when disabled).

There is also an opt-in **public text feed** (`feed.*`, off by default, managed on `/admin/bridge`):
when enabled and armed it re-publishes public-channel text messages HopWatch has decoded as compact
JSON to one MQTT broker, under `<root>/hopwatch/v1/text`, so a consumer such as Home Assistant gets
the whole de-duplicated feed without decrypting itself. It publishes broadcasts only (never DMs),
public-default-key channels only (never a private PSK), honours each sender's OK-to-MQTT bit, and is
QoS 0 and not retained. The payload is a stable add-only contract (`schema_version: 1`). See
`docs/bridge.md`.
