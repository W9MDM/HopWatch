<h1 align="center">HopWatch</h1>

<p align="center">
  <b>See your whole Meshtastic mesh, not just what your own node hears.</b><br>
  Live maps, real RF coverage, and answers to "why can't they hear me?"<br>
  Self-hosted, free, and quiet: it listens, and never transmits unless you turn that on.
</p>

<p align="center">
  <a href="https://github.com/W9MDM/HopWatch/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/W9MDM/HopWatch?color=dc2626"></a>
  <a href="https://github.com/W9MDM/HopWatch/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/W9MDM/HopWatch/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-blue"></a>
  <img alt="Node.js 22.6+" src="https://img.shields.io/badge/node-22.6%2B-3c873a">
</p>

<p align="center">
  <img src="docs/images/livemap.gif" alt="The live map: packets pulsing between nodes and gateways around a lake" width="900">
</p>

<p align="center"><sub>Every picture here shows the built-in demo: 65 made-up nodes, not anyone's real radios.</sub></p>

## What it answers

Your gateways already send everything they hear to an MQTT broker. HopWatch keeps all of it, and
remembers **which gateway heard each packet, how well, and through how many hops**.

| You want to know | Where to look |
|---|---|
| Who can actually hear my node, and how close to the edge am I? | **Node reach**: a grade, a map, and the margin on every link |
| Where does coverage really end? | **Wardrive**: drive around with a GPS node and it draws the map |
| Which node takes the mesh down if it dies? | **Mesh resilience**: single points of failure, ranked |
| Where should the next repeater go? | **Site planner** and **line of sight**, using real terrain |
| Did my message get out? | **Message reach**: how many gateways heard it |
| Did the new antenna help? | Week-over-week receivers, plus signal charts per link |

<table>
  <tr>
    <td width="50%"><img src="docs/images/map.webp" alt="Map of nodes and the direct radio links between them"><br><b>Map.</b> Nodes, hop counts and the direct links between them.</td>
    <td width="50%"><img src="docs/images/reach.webp" alt="Node reach page with a letter grade and a map of the stations that hear it"><br><b>Node reach.</b> How far one node really gets, in plain words.</td>
  </tr>
  <tr>
    <td><img src="docs/images/wardrive.webp" alt="Wardrive map with signal-colored dots along a lake road"><br><b>Wardrive.</b> Measured coverage from a drive, not a guess.</td>
    <td><img src="docs/images/resilience.webp" alt="Mesh resilience page with a failure simulation chart"><br><b>Mesh resilience.</b> What happens when the busiest relays fail.</td>
  </tr>
  <tr>
    <td><img src="docs/images/dashboard.webp" alt="Dashboard with mesh health, traffic and trends"><br><b>Dashboard.</b> Mesh health and traffic at a glance.</td>
    <td><img src="docs/images/graph.webp" alt="Graph of the mesh laid out in hop rings"><br><b>Mesh graph.</b> Who connects to whom, laid out by hops.</td>
  </tr>
</table>

There is a lot more: chat, traceroutes, battery forecasts, spoofing checks, alerts to Discord or
email, roles and sign-in, Prometheus metrics, and MeshCore alongside Meshtastic. See
**[every feature](docs/features.md)**.

## Try it without a radio

You need [Node.js](https://nodejs.org) 22.6 or newer and a MySQL 8 or MariaDB 10.5+ server.

```bash
git clone https://github.com/W9MDM/HopWatch.git
cd HopWatch
HOPWATCH_DB_ADMIN_PASSWORD=your-root-password ./install.sh --create-db
npm run demo      # loads a made-up mesh, takes a few minutes
npm run dev       # open http://localhost:3000
```

Want to see the live map move? Run `npm run demo -- --live` in a second terminal. The demo only loads
into an empty database, so it can't mix with real data. When you're ready for your own mesh, start
with a new, empty database.

## Run it for real

On a Linux server with MariaDB, one command installs everything, creates the database and starts the
services:

```bash
sudo bash scripts/linux-install.sh
```

Sign in with the admin password it prints, then add your broker under
**Admin -> Settings -> Ingest (brokers)**. No broker yet? `sudo bash scripts/install-mqtt.sh` sets one
up that is ready for Meshtastic.

Windows, macOS, manual setup, updating and database tuning are in the
**[install guide](docs/install.md)**.

## How it works

```mermaid
flowchart LR
  N[Mesh nodes] -- LoRa --> G[Your gateways]
  G -- MQTT --> I[Ingest]
  I --> D[(MySQL / MariaDB)]
  D <--> W[Worker: coverage, health, alerts]
  D --> U[Web UI and API]
```

One packet heard by five gateways is **one packet and five receptions**, each with its own signal and
hop count. HopWatch keeps every one of them, which is what makes the coverage and reach pages
possible.

**Quiet by default.** A fresh install only listens. Sending messages or traceroutes needs an admin to
turn it on and arm it, stays inside rate and airtime limits, and is logged. See [docs/tx.md](docs/tx.md).

## Docs

| | |
|---|---|
| [Features](docs/features.md) | Everything it does, page by page |
| [Setup walkthrough](docs/SETUP.md) | New here? Start to finish, step by step |
| [Install guide](docs/install.md) | Install, update, tune, run your own broker |
| [Going public](docs/going-public.md) | Put it on the internet safely |
| [Settings](docs/config.md) | Every setting and its default |
| [API and metrics](docs/api.md) | JSON API, Prometheus, Home Assistant |
| [Roles and sign-in](docs/rbac.md) | Who can see and do what |
| [Transmitting](docs/tx.md) and [MQTT bridge](docs/bridge.md) | The opt-in parts, and their safety limits |
| [MeshCore](docs/meshcore.md) | Watching MeshCore next to Meshtastic |

## Get involved

Running HopWatch on your mesh? [Tell us what is missing or broken](https://github.com/W9MDM/HopWatch/issues/new/choose),
or send a fix: [CONTRIBUTING.md](CONTRIBUTING.md) gets you running in three commands. If it helps your
mesh, a star helps other people find it.

HopWatch is [GPL-3.0](LICENSE). It is a community project and is not affiliated with Meshtastic LLC or
MeshCore.
