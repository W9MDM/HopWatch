// A made-up mesh for `npm run demo`: fictional nodes around Lake Tahoe, a simple radio model and a
// managed-flood simulation, so a fresh install has something to look at without a radio or a broker.
//
// Pure and deterministic (seeded PRNG, no DB, no clock, no network) so it can be unit-tested and so
// the README screenshots can be reproduced. scripts/demo.ts feeds the output through the real ingest
// pipeline: the demo exercises the same classification, dedup and side-table code as live traffic.
//
// Every name, id and message here is invented. The places are real only so the basemap makes sense.
import type { NormalizedEnvelope, ParsedPayload } from "../meshtastic/types.ts";
import { BROADCAST_ADDR, formatNodeId } from "../meshtastic/types.ts";
import { haversineKm } from "../lib/geo.ts";

/** Demo node ids are 0xde3000NN, so they are recognizable and never mistaken for real nodes. */
export const DEMO_ID_BASE = 0xde300000;
export const isDemoNodeId = (id: number): boolean => ((id >>> 0) & 0xffffff00) >>> 0 === DEMO_ID_BASE;
export const DEMO_BROKER_ID = "demo";

const CHANNEL = "LongFast";
const PRIVATE_CHANNEL = "SkiPatrol";
const NOISE_FLOOR_DBM = -97;
const DEMOD_FLOOR_DB = -17.5; // LongFast
/** Share of copies lost to another packet on the air at the same time. */
const COLLISION_CHANCE = 0.14;
const HOP_START = 4;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

type Site = "ridge" | "hill" | "town" | "mobile";
type LatLon = [number, number];

export interface DemoNode {
  id: number;
  long: string;
  short: string;
  hw: string;
  role: string;
  lat: number;
  lon: number;
  alt: number;
  site: Site;
  gateway: boolean;
  /** Never sends a position, so HopWatch has to estimate one. */
  noGps: boolean;
  /** Reports temperature / humidity / pressure. */
  weather: boolean;
  solar: boolean;
  firmware: string;
  txDbm: number;
  publicKey: Uint8Array;
  /** Fraction of the window at which the node first appears / goes quiet. */
  joins: number;
  leaves: number;
}

export interface DemoEvent { atMs: number; node: DemoNode; at: LatLon; to: number; parsed: ParsedPayload | null; port: number; channel: string }
export interface DemoReception { env: NormalizedEnvelope; rawTopic: string; atMs: number }

// ---------------------------------------------------------------------------
// Seeded randomness
// ---------------------------------------------------------------------------
export type Rng = () => number;

export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
}

const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;

// ---------------------------------------------------------------------------
// Geography
// ---------------------------------------------------------------------------
/** The road around the lake: the route the mobile nodes drive, and a good enough shoreline. */
export const LAKE_LOOP: readonly LatLon[] = [
  [38.9137, -120.0037], [38.9336, -120.0396], [38.9420, -120.0700], [38.9545, -120.1100],
  [38.9790, -120.1040], [39.0100, -120.1200], [39.0370, -120.1250], [39.0660, -120.1300],
  [39.0866, -120.1600], [39.1140, -120.1600], [39.1410, -120.1510], [39.1677, -120.1440],
  [39.1880, -120.1200], [39.2130, -120.0950], [39.2270, -120.0810], [39.2377, -120.0260],
  [39.2270, -120.0040], [39.2400, -119.9450], [39.2200, -119.9290], [39.1990, -119.9300],
  [39.1500, -119.9290], [39.1060, -119.9160], [39.0880, -119.9370], [39.0440, -119.9480],
  [39.0060, -119.9470], [38.9780, -119.9420], [38.9600, -119.9420], [38.9440, -119.9700],
];

/** Ray casting. Keeps random houses out of the water. */
export function inLake([lat, lon]: LatLon): boolean {
  let inside = false;
  for (let i = 0, j = LAKE_LOOP.length - 1; i < LAKE_LOOP.length; j = i++) {
    const [yi, xi] = LAKE_LOOP[i]!, [yj, xj] = LAKE_LOOP[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Position along the loop, `t` in laps (wraps). */
export function alongLoop(t: number): LatLon {
  const n = LAKE_LOOP.length;
  const x = (((t % 1) + 1) % 1) * n;
  const i = Math.floor(x), f = x - i;
  const a = LAKE_LOOP[i % n]!, b = LAKE_LOOP[(i + 1) % n]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

// [long, short, lat, lon, alt m, hardware, role, gateway, solar]
const INFRA: readonly [string, string, number, number, number, string, string, Site, boolean, boolean][] = [
  ["Granite Perch", "GRNP", 39.2870, -119.9660, 2950, "STATION_G2", "ROUTER", "ridge", true, true],
  ["Whitebark Ridge", "WBRK", 39.1400, -119.8930, 2800, "RAK4631", "ROUTER", "ridge", false, true],
  ["Lost Marmot", "MRMT", 39.0440, -119.8830, 2790, "RAK4631", "ROUTER", "ridge", true, true],
  ["Tallgrass Summit", "TALL", 38.9060, -120.0980, 2960, "STATION_G2", "ROUTER", "ridge", false, true],
  ["Echo Shelf", "ECHO", 39.0690, -120.1990, 2660, "RAK4631", "ROUTER_LATE", "ridge", false, true],
  ["Lookout Nine", "LK09", 39.2920, -120.0330, 2650, "RAK4631", "ROUTER_LATE", "ridge", false, true],
  ["Snowplow Depot", "SNOW", 38.9170, -119.9880, 1910, "HELTEC_V4", "CLIENT", "town", true, false],
  ["Harbor Light", "HRBR", 39.1690, -120.1480, 1905, "HELTEC_V3", "CLIENT", "town", true, false],
  ["Depot Street", "DEPO", 39.3270, -120.1850, 1780, "HELTEC_V3", "CLIENT", "town", true, false],
  ["Copper Kettle", "COPR", 39.2480, -119.9500, 1960, "TBEAM", "CLIENT", "town", true, false],
  ["Sagebrush Flats", "SAGE", 39.1640, -119.7660, 1430, "HELTEC_V3", "CLIENT", "town", true, false],
];

// [center, spread in degrees, how many, base altitude]
const TOWNS: readonly [LatLon, number, number, number][] = [
  [[38.9140, -119.9950], 0.022, 13, 1910],
  [[38.9640, -119.9330], 0.010, 4, 1930],
  [[39.1740, -120.1520], 0.013, 6, 1910],
  [[39.2420, -120.0320], 0.009, 4, 1920],
  [[39.2500, -119.9520], 0.013, 6, 1960],
  [[39.3270, -120.1890], 0.018, 7, 1790],
  [[39.1640, -119.7700], 0.024, 8, 1430],
  [[39.0070, -119.9420], 0.007, 2, 1940],
  [[39.0720, -120.1420], 0.008, 2, 1930],
];

const NAMES: readonly [string, string][] = [
  ["Blue Heron", "HERN"], ["Pinecone", "PINE"], ["Trailhead Coffee", "COFE"], ["Night Owl", "OWL"],
  ["Rusty Anchor", "RUST"], ["Basecamp 2", "BC2"], ["Juniper House", "JUNI"], ["Quiet Bear", "BEAR"],
  ["Cabin 14", "CB14"], ["Ham Shack Annex", "SHAK"], ["Paper Lantern", "LANT"], ["Moss Garage", "MOSS"],
  ["Fern Hollow", "FERN"], ["Two Socks", "SOCK"], ["Driftwood", "DRFT"], ["Kettle Pond", "KETL"],
  ["Back Porch", "PRCH"], ["Lucky Penny", "PENY"], ["Tin Roof", "TIN"], ["Sundial", "SUN"],
  ["Otter Creek", "OTTR"], ["Bike Shed", "BIKE"], ["Maple Desk", "MAPL"], ["Garden Gnome", "GNOM"],
  ["Fifth Wheel", "5WHL"], ["Woodpile", "WOOD"], ["Little Comet", "CMET"], ["North Window", "NWIN"],
  ["Gravel Pit", "GRVL"], ["Red Canoe", "CANO"], ["Attic Antenna", "ATIC"], ["Field Notes", "NOTE"],
  ["Magpie", "MAGP"], ["Snow Globe", "GLOB"], ["Coyote Bend", "COYO"], ["Porchlight", "PLIT"],
  ["Fox Den", "FOX"], ["Switchback", "SWCH"], ["Mailbox 7", "MBX7"], ["Teapot", "TPOT"],
  ["Lantern Hill", "LHIL"], ["Pocket Radio", "PKT"], ["Yellow Door", "YDOR"], ["Slow Turtle", "TRTL"],
  ["Windsock", "WSOC"], ["Barn Cat", "BCAT"], ["Clover", "CLVR"], ["Tall Mug", "TMUG"],
  ["Acorn", "ACRN"], ["Velcro", "VLCR"], ["Snowshoe", "SHOE"], ["Birdhouse", "BRDH"],
];

const CLIENT_HW = ["HELTEC_V3", "HELTEC_V3", "HELTEC_V4", "RAK4631", "T_ECHO", "T_DECK", "TBEAM", "SEEED_WIO_TRACKER_L1", "TRACKER_T1000_E"] as const;
const FIRMWARE = ["2.7.15", "2.7.15", "2.7.15", "2.7.11", "2.6.11", "2.5.20"] as const;

export function buildNodes(seed = 7): DemoNode[] {
  const rng = makeRng(seed);
  const out: DemoNode[] = [];
  const add = (n: Omit<DemoNode, "id" | "publicKey" | "firmware" | "txDbm">) => {
    // The low byte is what a relay puts on the air, so it is unique and never 0 or 0xff.
    const id = (DEMO_ID_BASE + out.length + 0x11) >>> 0;
    out.push({
      ...n, id, firmware: pick(rng, FIRMWARE), txDbm: n.hw === "STATION_G2" ? 27 : 22,
      publicKey: Uint8Array.from({ length: 32 }, () => Math.floor(rng() * 256)),
    });
  };

  for (const [long, short, lat, lon, alt, hw, role, site, gateway, solar] of INFRA) {
    add({ long, short, lat, lon, alt, hw, role, site, gateway, solar, noGps: false, weather: site === "ridge", joins: 0, leaves: 1 });
  }
  let i = 0;
  for (const [center, spread, count, alt] of TOWNS) {
    for (let k = 0; k < count; k++, i++) {
      let p: LatLon;
      do { p = [center[0] + gauss(rng) * spread * 0.6, center[1] + gauss(rng) * spread * 0.8]; } while (inLake(p));
      const [long, short] = NAMES[i]!;
      const r = rng();
      add({
        long, short, lat: p[0], lon: p[1], alt: alt + Math.round(rng() * 90), hw: pick(rng, CLIENT_HW),
        role: r < 0.16 ? "CLIENT_MUTE" : r < 0.26 ? "CLIENT_BASE" : "CLIENT",
        site: rng() < 0.12 ? "hill" : "town", gateway: false, solar: rng() < 0.1,
        noGps: i % 9 === 4, weather: i % 8 === 3,
        joins: i % 13 === 6 ? 0.55 + rng() * 0.35 : 0,
        leaves: i % 17 === 9 ? 0.6 + rng() * 0.2 : 1,
      });
    }
  }
  add({ long: "Delivery Van", short: "VAN", lat: 38.9137, lon: -120.0037, alt: 1900, hw: "TBEAM", role: "TRACKER", site: "mobile", gateway: false, solar: false, noGps: false, weather: false, joins: 0, leaves: 1 });
  add({ long: "Loop Rider", short: "LOOP", lat: 39.1677, lon: -120.1440, alt: 1900, hw: "TRACKER_T1000_E", role: "CLIENT", site: "mobile", gateway: false, solar: false, noGps: false, weather: false, joins: 0, leaves: 1 });
  return out;
}

// ---------------------------------------------------------------------------
// Radio model
// ---------------------------------------------------------------------------
/** Loss on top of log-distance, by how clear the two ends usually are of each other. */
function clutterDb(a: Site, b: Site): number {
  const height = (s: Site) => (s === "ridge" ? 2 : s === "hill" ? 1 : 0);
  // The lake road looks out over open water, which carries a long way.
  if (a === "mobile") return b === "ridge" ? 2 : 13;
  return [24, 20, 12, 3, -8][height(a) + height(b)]!;
}

export interface Radio { rssi(from: DemoNode, at: LatLon, to: DemoNode, rng: Rng): { rssi: number; snr: number } | null }

export function makeRadio(seed = 7): Radio {
  // One fixed offset per pair (terrain, trees, antenna pattern), the same in both directions.
  const shadow = (a: number, b: number) => gauss(makeRng(Math.imul(Math.min(a, b), 2654435761) ^ Math.max(a, b) ^ seed)) * 6;
  return {
    rssi(from, at, to, rng) {
      if (rng() < COLLISION_CHANCE) return null;
      const km = Math.max(0.05, haversineKm({ lat: at[0], lon: at[1] }, { lat: to.lat, lon: to.lon }));
      const loss = 100 + 27 * Math.log10(km) + clutterDb(from.site, to.site) + shadow(from.id, to.id) + gauss(rng) * 3.5;
      const rssi = Math.min(-25, from.txDbm + 4 - loss);
      const snr = Math.min(rssi - NOISE_FLOOR_DBM, 7 + gauss(rng) * 2);
      if (snr < DEMOD_FLOOR_DB) return null;
      return { rssi: Math.round(rssi), snr: Math.round(snr * 4) / 4 };
    },
  };
}

/** Chance a node repeats a packet it just heard. Clients mostly stay quiet: someone beat them to it. */
function relayChance(n: DemoNode): number {
  if (n.role === "ROUTER" || n.role === "ROUTER_LATE") return 0.97;
  if (n.role === "CLIENT" || n.role === "CLIENT_BASE") return 0.22;
  return 0;
}

export interface Heard { node: DemoNode; hops: number; relay: DemoNode; rssi: number; snr: number; path: DemoNode[] }

/** Managed flood: each node keeps the first copy it hears, then may repeat it if hops remain. */
export function flood(src: DemoNode, at: LatLon, nodes: readonly DemoNode[], radio: Radio, rng: Rng, hopStart = HOP_START): Map<number, Heard> {
  const heard = new Map<number, Heard>();
  let frontier: { node: DemoNode; at: LatLon; path: DemoNode[] }[] = [{ node: src, at, path: [] }];
  for (let hops = 0; hops <= hopStart && frontier.length > 0; hops++) {
    const next: typeof frontier = [];
    for (const n of nodes) {
      if (n.id === src.id || heard.has(n.id)) continue;
      let best: Heard | null = null;
      for (const tx of frontier) {
        const r = radio.rssi(tx.node, tx.at, n, rng);
        if (r && (!best || r.snr > best.snr)) best = { node: n, hops, relay: tx.node, ...r, path: tx.path };
      }
      if (!best) continue;
      heard.set(n.id, best);
      if (rng() < relayChance(n)) next.push({ node: n, at: [n.lat, n.lon], path: [...best.path, n] });
    }
    frontier = next;
  }
  return heard;
}

// ---------------------------------------------------------------------------
// Traffic
// ---------------------------------------------------------------------------
// Read in order, one speaker after another, so the chat page looks like people talking.
const CHAT: readonly string[] = [
  "Good morning mesh", "Morning! Clear skies up here", "Anyone hear me from the marina?", "Loud and clear, 2 hops",
  "New antenna is up, how do I sound?", "Got you direct now, big improvement", "Nice, that was worth the ladder",
  "Snow is starting on the pass", "Chains required over the summit", "Copy, thanks. Taking the long way", "Is the west shore road open?",
  "Open, one lane at the bend", "Who runs Granite Perch? Great coverage", "That one is a group effort, solar on the ridge",
  "First message from my new node!", "Welcome! 4 gateways heard that", "What antenna are you using?", "Just the stock one for now",
  "Get it near a window and you will be surprised", "Moved it to the attic, much better", "Told you",
  "Power is out on our block", "Same here, node is on battery", "How long does yours last?", "About three cloudy days on solar",
  "Power is back", "Range test from the trailhead", "Heard you from across the lake!", "No way, on 22 dBm?", "Yep, one hop through the ridge",
  "Lift line is short today", "On my way", "Wind is picking up on the ridge", "Heading down the hill now", "Coffee at the usual spot?",
  "Be there in 20", "Firmware update went fine", "Which version?", "2.7.15, no trouble so far", "Anyone else see that meteor?",
  "Saw it! Right over the lake", "Dinner is ready", "73 all, good night", "Good night mesh",
];

/** Busier in the day than at night (local time is roughly UTC-8 at the lake). */
function dayShape(ms: number): number {
  const h = ((ms / HOUR_MS - 8) % 24 + 24) % 24;
  return 0.25 + 0.75 * Math.max(0, Math.sin(((h - 6) / 17) * Math.PI));
}

export interface TrafficOptions { nodes: readonly DemoNode[]; startMs: number; endMs: number; seed?: number }

function telemetry(n: DemoNode, ms: number, startMs: number, rng: Rng): ParsedPayload {
  const day = Math.max(0, Math.sin((((ms / HOUR_MS - 8) % 24 + 24) % 24 - 6) / 12 * Math.PI));
  const wall = n.gateway && !n.solar;
  const battery = wall ? 101 : n.solar ? Math.round(68 + day * 28 + gauss(rng) * 2) : Math.round(92 - (((ms - startMs) / DAY_MS) * 17 + (n.id % 50)) % 75);
  return {
    kind: "telemetry",
    metrics: {
      battery_pct: Math.max(4, Math.min(101, battery)),
      voltage: Math.round((wall ? 4.2 : 3.35 + Math.min(100, battery) * 0.0083) * 1000) / 1000,
      chan_util: Math.round((6 + 9 * dayShape(ms) + (n.site === "ridge" ? 5 : 0) + rng() * 3) * 100) / 100,
      air_util_tx: Math.round((relayChance(n) > 0.9 ? 3.2 : 0.6) * (0.6 + dayShape(ms)) * 100) / 100,
      uptime: Math.round((ms - startMs) / 1000 + (n.id % 97) * 7200),
    },
  };
}

function weather(n: DemoNode, ms: number, rng: Rng): ParsedPayload {
  const h = ((ms / HOUR_MS - 8) % 24 + 24) % 24;
  const t = 4 + 7 * Math.sin(((h - 9) / 24) * 2 * Math.PI) - (n.alt - 1900) * 0.0065 + gauss(rng) * 0.3;
  return { kind: "telemetry", metrics: { temperature: Math.round(t * 10) / 10, humidity: Math.round(58 - t * 1.8 + gauss(rng) * 2), pressure: Math.round((1013.25 * Math.pow(1 - n.alt / 44330, 5.255) + Math.sin(ms / DAY_MS) * 4) * 10) / 10 } };
}

const nodeInfo = (n: DemoNode): ParsedPayload => ({ kind: "nodeinfo", longName: n.long, shortName: n.short, hwModel: n.hw, role: n.role, publicKey: n.publicKey, isLicensed: n.id % 7 === 0 });

/** Everything the mesh says between startMs and endMs, in time order. */
export function buildTraffic({ nodes, startMs, endMs, seed = 7 }: TrafficOptions): DemoEvent[] {
  const rng = makeRng(seed ^ 0x5bd1e995);
  const span = endMs - startMs;
  const ev: DemoEvent[] = [];
  const push = (atMs: number, node: DemoNode, port: number, parsed: ParsedPayload | null, extra: Partial<DemoEvent> = {}) => {
    if (atMs < startMs + node.joins * span || atMs >= startMs + node.leaves * span || atMs >= endMs) return;
    ev.push({ atMs, node, at: [node.lat, node.lon], to: BROADCAST_ADDR, parsed, port, channel: CHANNEL, ...extra });
  };
  const every = (hours: number, node: DemoNode, fn: (ms: number) => void) => {
    for (let t = startMs + node.joins * span + rng() * hours * HOUR_MS * 0.5; t < endMs; t += hours * HOUR_MS * (0.9 + rng() * 0.2)) fn(t);
  };

  for (const n of nodes) {
    push(startMs + n.joins * span + 1000, n, 4, nodeInfo(n));
    every(6, n, (t) => push(t, n, 4, nodeInfo(n)));
    every(2, n, (t) => push(t, n, 67, telemetry(n, t, startMs, rng)));
    if (n.weather) every(1.5, n, (t) => push(t, n, 67, weather(n, t, rng)));
    if (!n.noGps && n.site !== "mobile") {
      every(3, n, (t) => push(t, n, 3, { kind: "position", latitude: n.lat, longitude: n.lon, altitudeM: n.alt, precisionBits: 32 }));
    }
    if (n.gateway) {
      every(8, n, (t) => push(t, n, 73, {
        kind: "mapreport", longName: n.long, shortName: n.short, hwModel: n.hw, role: n.role, firmwareVersion: n.firmware,
        region: "US", modemPreset: "LONG_FAST", hasDefaultChannel: true, latitude: null, longitude: null, altitudeM: null,
        precisionBits: null, numOnlineLocalNodes: 30 + Math.floor(rng() * 25),
      }));
    }
  }

  // Two drives a day around the lake, a fix every 90 seconds: this is what fills the wardrive map.
  const movers = nodes.filter((n) => n.site === "mobile");
  for (let day = 0; day * DAY_MS < span; day++) {
    movers.forEach((n, m) => {
      const depart = startMs + day * DAY_MS + (16 + m * 5 + rng() * 2) * HOUR_MS; // 08:00 and 13:00 local
      const lapMs = 2.6 * HOUR_MS, dir = day % 2 ? -1 : 1, from = m * 0.4;
      for (let t = 0; t < lapMs; t += 90_000) {
        const at = alongLoop(from + (dir * t) / lapMs);
        push(depart + t, n, 3, { kind: "position", latitude: at[0], longitude: at[1], altitudeM: 1900, precisionBits: 32 }, { at });
      }
    });
  }

  const talkers = nodes.filter((n) => n.site === "town" && n.role !== "CLIENT_MUTE").slice(0, 22);
  const hours = span / HOUR_MS;
  let line = 0, last: DemoNode | null = null;
  for (let h = 0; h < hours; h++) {
    const base = startMs + h * HOUR_MS;
    for (let k = 0; k < 3; k++) {
      if (rng() >= dayShape(base)) continue;
      let who = pick(rng, talkers);
      while (who === last) who = pick(rng, talkers);
      last = who;
      push(base + (k + rng() * 0.9) * (HOUR_MS / 3), who, 1, { kind: "text", text: CHAT[line++ % CHAT.length]! });
    }
    for (let k = 0; k < 2; k++) {
      const a = pick(rng, talkers), b = pick(rng, nodes);
      if (a.id !== b.id) push(base + rng() * HOUR_MS, a, 70, { kind: "traceroute", route: [], routeBack: [], snrTowards: [], snrBack: [] }, { to: b.id });
    }
    // Traffic HopWatch has no key for: it is counted and mapped, never read.
    for (let k = 0; k < 4; k++) if (rng() < 0.6) push(base + rng() * HOUR_MS, pick(rng, talkers), 0, null, { channel: PRIVATE_CHANNEL });
  }
  return ev.sort((a, b) => a.atMs - b.atMs);
}

/** Who heard it: one envelope per gateway, exactly what a set of MQTT gateways would uplink. */
export function receive(e: DemoEvent, nodes: readonly DemoNode[], radio: Radio, rng: Rng): DemoReception[] {
  const heard = flood(e.node, e.at, nodes, radio, rng);
  const packetId = Math.floor(rng() * 0xfffffffe) + 1;
  let parsed = e.parsed;
  if (parsed?.kind === "traceroute") {
    // The real path to the target, or an unanswered request if it never got there.
    const path = heard.get(e.to)?.path ?? [];
    parsed = { ...parsed, route: path.map((n) => n.id), snrTowards: [...path, null].map(() => Math.round((gauss(rng) * 4 + 2) * 4)) };
  }

  const envelope = (gw: DemoNode, h: Heard | null): DemoReception => {
    const atMs = e.atMs + (h ? h.hops * 1100 + Math.floor(rng() * 400) : 0);
    return {
      atMs,
      rawTopic: `msh/US/demo/2/${e.port === 73 ? "map" : "e"}/${e.channel}/${formatNodeId(gw.id)}`,
      env: {
        gatewayId: gw.id, channelId: e.channel, fromJson: false,
        packet: {
          meshPacketId: packetId, from: e.node.id, to: e.to, channel: 0, channelIsHash: parsed === null,
          hopStart: HOP_START, hopLimit: HOP_START - (h?.hops ?? 0), relayNode: h ? h.relay.id & 0xff : null,
          rxRssi: h?.rssi ?? null, rxSnr: h?.snr ?? null, rxTimeMs: atMs, wantAck: e.to !== BROADCAST_ADDR, viaMqtt: false,
          okToMqtt: true, encrypted: parsed ? null : new Uint8Array(24), cipherText: null, pkiEncrypted: false, publicKey: null,
          decoded: parsed ? { portnum: e.port, portName: "", payload: new Uint8Array(), bitfield: 1, parsed } : null,
        },
      },
    };
  };

  // Map reports are published straight to MQTT by the node itself and never cross the air.
  if (e.port === 73) return [envelope(e.node, null)];
  const out: DemoReception[] = [];
  if (e.node.gateway) out.push(envelope(e.node, null));
  for (const gw of nodes) {
    const h = gw.gateway ? heard.get(gw.id) : undefined;
    if (h) out.push(envelope(gw, h));
  }
  return out;
}

/** NeighborInfo for the routers: who they hear directly right now. */
export function neighborEvents(nodes: readonly DemoNode[], radio: Radio, rng: Rng, atMs: number): DemoEvent[] {
  return nodes.filter((n) => n.role.startsWith("ROUTER")).map((n) => ({
    atMs, node: n, at: [n.lat, n.lon] as LatLon, to: BROADCAST_ADDR, port: 71, channel: CHANNEL,
    parsed: {
      kind: "neighborinfo" as const, node: n.id,
      neighbors: nodes.filter((o) => o.id !== n.id)
        .map((o) => ({ node: o.id, r: radio.rssi(o, [o.lat, o.lon], n, rng) }))
        .filter((x) => x.r !== null).sort((a, b) => b.r!.snr - a.r!.snr).slice(0, 10)
        .map((x) => ({ node: x.node, snr: x.r!.snr })),
    },
  }));
}
