# Installing and running HopWatch

Every way to install, update and run HopWatch. The short version is in the [README](../README.md).

## Prerequisites

- Node.js 22.6+ (24 recommended). No Docker is used.
- A MySQL 8 (or MariaDB 10.5+) server you can reach.

## Quick install

Run the installer (Node only, cross-platform). It copies the config and `.env` from the
examples, creates data directories, installs dependencies, and runs migrations:

```bash
# Linux / macOS / Git-Bash
./install.sh

# Windows PowerShell
.\install.ps1

# or directly, anywhere
npm run setup
```

Useful flags: `--create-db` also creates the MySQL database and user (reads target names from
`config/hopwatch.yaml`; admin creds from `HOPWATCH_DB_ADMIN_USER` / `HOPWATCH_DB_ADMIN_PASSWORD`,
defaulting to `root`). `--skip-install` and `--skip-migrate` skip those steps.

```bash
HOPWATCH_DB_ADMIN_PASSWORD=rootpw ./install.sh --create-db
```

Setup generates strong random values for `HOPWATCH_SESSION_SECRET`, `HOPWATCH_MASTER_KEY` and
`HOPWATCH_ADMIN_PASSWORD` (printing the admin password once) and locks `.env` to owner-only, so
you do not hand-edit secrets: just point `HOPWATCH_DB_*` at your database. Everything else -
brokers, channel keys, forwarding, TX, alerts, roles - is configured in the admin UI and encrypted
at rest, so a new operator never edits config files after this. Then start the three processes
shown below. (In production the app refuses to start on an empty or example-placeholder session
secret, so a forgeable admin session can't happen by accident.) The manual steps the installer
automates are documented next.

## Linux deployment (systemd)

For a Linux server with MariaDB, one command does everything: installs dependencies,
generates secrets, creates the database and user via MariaDB socket login (`sudo mariadb`,
no root password needed), points the app at the unix socket, migrates, builds, and installs
+ enables the systemd services:

```bash
# from the app directory (e.g. /opt/hopwatch)
sudo bash scripts/linux-install.sh
```

It prints a generated admin password on first run (also written to `.env`). Flags:
`--no-db`, `--no-systemd`, `--no-build`, `--user=NAME` (service user, defaults to the
invoking user). It installs and enables `hopwatch-ingest`, `hopwatch-worker`, and
`hopwatch-web` (unit templates in `deploy/systemd/`, with `EnvironmentFile=.env`), plus
`hopwatch-update.timer`: an auto-updater that checks every minute and, when the git remote
has new commits or an admin pressed "Update now" in `/admin`, pulls, rebuilds, and restarts
all services (`scripts/linux-autoupdate.sh`; disable with
`systemctl disable --now hopwatch-update.timer`). Check them:

```bash
systemctl status hopwatch-web
journalctl -u hopwatch-ingest -f
```

**Database tuning.** MariaDB's default 128M InnoDB buffer pool is far too small for HopWatch's
working set, so the installer writes `/etc/mysql/mariadb.conf.d/60-hopwatch.cnf` (or
`/etc/my.cnf.d/60-hopwatch.cnf`) if it does not exist: a buffer pool of a quarter of RAM (256M to
2G), 64M in-memory temp tables, a 16M MyISAM key buffer, and a slow-query log at 1 s in
`/var/log/mysql/mariadb-slow.log`. Everything but the buffer pool applies immediately; restart
MariaDB once (`sudo systemctl restart mariadb`) for the pool. On an existing install, create the
same file by hand and restart.

Omit `--systemd` to just install/build without services, or `--create-db` if the database
already exists. To update an existing deployment in place (pull, reinstall, migrate, rebuild,
restart services):

```bash
bash scripts/linux-update.sh
```

Flags: `linux-install.sh` takes `--no-db`, `--no-systemd`, `--no-build`, `--user=NAME`, `--with-mqtt`;
`linux-update.sh` takes `--no-build`, `--no-restart`, `--no-pull`.

## Run your own MQTT broker

HopWatch is a reader: it ingests from one or more MQTT brokers. The public broker
(`mqtt.meshtastic.org`) rate-limits and strips detail (neighbor info, precise position), so a live
map built from it cannot show neighbor links. Point your gateways at your **own** broker and you get
everything they uplink: neighbors, positions, full coverage. A one-shot installer sets up a
Mosquitto broker tuned for Meshtastic:

```bash
sudo bash scripts/install-mqtt.sh                 # auth on, user "meshtastic", random password
sudo bash scripts/install-mqtt.sh --anonymous     # no auth (trusted LAN only)
# flags: --user=NAME --password=SECRET --anonymous --port=N --no-service
```

It installs Mosquitto, writes a Meshtastic-tuned config with a network listener, creates the user,
enables the service, and prints the exact gateway settings. It is standalone (you can run it on any
Debian/Ubuntu host for MeshView or other tooling without installing HopWatch), or run the full
install with `--with-mqtt` to get both. Then add the broker in `/admin > Settings > MQTT brokers`
(host `127.0.0.1`, topic `msh/#`). On each gateway: MQTT enabled, Map reporting on, channel Uplink
enabled, so neighbor/position data actually reaches the broker.

## Expose it publicly

To put your dashboard (and broker) on the internet, [`docs/going-public.md`](going-public.md) is
a complete, beginner-followable walkthrough: the web UI via a **Cloudflare Tunnel** (no port
forwarding, free TLS) or an **nginx** reverse proxy, and - for remote gateways - exposing the **MQTT
broker** (Mosquitto TLS on 8883, an nginx stream proxy, or a VPS relay when you are behind CGNAT).
For the web-only Cloudflare Tunnel steps on their own, see
[`docs/cloudflare-tunnel.md`](cloudflare-tunnel.md).

## Setup (manual)

1. Create the database and a user (adjust names/passwords):

   ```sql
   -- MySQL 8 or MariaDB 10.5+. On MariaDB, connect with socket login: `sudo mariadb`.
   CREATE DATABASE hopwatch CHARACTER SET utf8mb4;
   CREATE USER 'hopwatch'@'localhost' IDENTIFIED BY 'hopwatch';
   GRANT ALL PRIVILEGES ON hopwatch.* TO 'hopwatch'@'localhost';
   FLUSH PRIVILEGES;
   ```

   (The Linux installer does all of this for you; see "Linux deployment" above.)

2. Configure:

   ```bash
   cp config/hopwatch.example.yaml config/hopwatch.yaml
   cp .env.example .env
   ```

   Edit `config/hopwatch.yaml` (timezone, retention, alerts) and set secrets in `.env`. Note:
   **MQTT brokers, channel keys, forwarding rules, position estimation, TX, roles, and Discord
   SSO are managed in the admin UI** (`/admin/settings`, `/admin/tx`, `/admin/roles`) once
   running; YAML values only seed the database on first run. Edits in the UI hot-reload the
   ingest daemon within ~5s. Operational secrets (broker/SMTP passwords, Discord client secret,
   forwarding targets) are entered in the admin UI and encrypted at rest, not put in `.env`.
   The only secrets in `.env` are the bootstrap set: `HOPWATCH_DB_PASSWORD`,
   `HOPWATCH_SESSION_SECRET`, `HOPWATCH_MASTER_KEY`, `HOPWATCH_ADMIN_PASSWORD`.
   Any config key can be overridden by an env var named `HOPWATCH_<DOTTED_PATH_UPPERCASED>`.

3. Install and validate:

   ```bash
   npm install
   npm run config:check
   npm run migrate
   ```

4. Run the three processes (each in its own terminal):

   ```bash
   npm run ingest    # MQTT -> MySQL
   npm run worker    # rollups, roster, retention, RF/propagation, position estimation, forwarding
   npm run dev       # web UI + API at http://localhost:3000
   ```

   For production, build once and start: `npm run build` then `npm run start` (plus the ingest
   and worker processes). A process manager such as pm2 or systemd units is a good fit; the
   three roles are independent and restart-safe.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Next.js dev server (UI + API) |
| `npm run build` / `npm run start` | production web build and serve |
| `npm run ingest` | ingest daemon |
| `npm run worker` | rollups, retention, RF/propagation, position estimation, forwarding |
| `npm run migrate` | apply SQL migrations (also runs on ingest/worker startup; a file that fails mid-way is recorded as partial and resumes from the statement it reached, since MySQL DDL cannot be rolled back) |
| `npm run demo` | fill an empty database with a made-up mesh (`-- --days=N`, `-- --live`); see "Demo data" below |
| `npm run config:check` | validate config and print a summary |
| `npm run test` | unit tests |
| `npm run typecheck` | `tsc --noEmit` |

## Demo data

`npm run demo` loads a fictional mesh around Lake Tahoe: 65 nodes, 7 gateways, three days of packets,
chat, traceroutes and drives. It makes no MQTT or radio connection. The packets go through the same
ingest code as live traffic, then the worker's read-only jobs run once, so every page has something to
show. It takes a few minutes.

```bash
npm run demo                  # three days of history
npm run demo -- --days=7      # more history (1 to 30), slower
npm run demo -- --live        # then keep generating traffic, so the live map moves (Ctrl+C stops it)
```

It only loads into an empty database and stops if it finds real nodes, so the two never mix. To move to
your own mesh, create a new database (or drop and recreate this one) and run `npm run migrate`.

## Tests

`npm run test` runs the pure-logic unit tests with Node's built-in test runner (no DB
required). Suites cover: reception classification for every edge case (zero-hop direct,
relayed, self-gated, MQTT-injected, old-firmware missing `hop_start`, relay byte, inconsistent
headers, multi-gateway); channel-key expansion, the channel hash, and AES-CTR round-trip;
envelope decode including channel-hash key selection, PSK-less plaintext channels and the PKI
short-circuit; secret encryption (AES-256-GCM round-trip, and degrading to unset on a master-key
mismatch instead of throwing); node fingerprinting; live-map coalescing/relay
resolution; and position estimation (per-tier synthetic geometry, relay exclusion, and the
mobile-variance radius widening).

## Project layout

```
config/                 example YAML config
db/migrations/          SQL schema (partitioned tables, rollups, event/estimate tables)
src/config/             Zod schema + loader with env overrides
src/meshtastic/         topic parse, decode, crypto, reception classification
src/ingest/             broker connectors, dedup, ingest pipeline, daemon entry
src/demo/               the made-up mesh behind `npm run demo`
src/worker/             rollups, retention, RF/propagation, position estimation, forwarding
src/db/                 pool, migrate runner, partition helpers, read queries, settings
src/app/                Next.js App Router pages + API routes
src/lib/                time (UTC), formatting, csv, geo, map icons, estimation math
test/                   unit tests
docs/                   features, install, config, API, Grafana dashboard
```

## Notes

- All datetimes are stored in UTC. The UI renders `server.local_timezone`.
- The mute list affects display only, and HopWatch refuses to DM or traceroute muted nodes.
  With TX disabled or disarmed (the default), nothing HopWatch does reaches the mesh.
- `@meshtastic/protobufs` is the one integration point in `src/meshtastic/decode.ts`; if a
  version bump changes an export name, that file is the only place to adjust.
