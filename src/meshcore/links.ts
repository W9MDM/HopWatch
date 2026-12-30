// Radio links between MeshCore stations and the radios they hear, from saved receptions. Pure.
//
// A link's signal is a fair guide to quality with one catch: packets too weak to decode are never seen,
// so the average of a poor link looks better than the link is. Packet counts show that side of it.

/** One day of one radio heard by one station. `from` is a relay hash (2 to 6 hex digits) or, for an
 * advert heard with no relay, the sender's whole key. */
export interface LinkDay { station: string; from: string; day: string; n: number; snr_n: number; snr_sum: number | null; rssi_sum: number; first: string; last: string }
export interface Radio { pubkey: string; name: string | null }

export type Quality = "strong" | "fair" | "edge" | "unknown";
export type Trend = "better" | "worse" | "steady" | "unknown";
export interface McLink {
  station: string;
  /** The radio's whole key when it is certain, otherwise the relay hash. */
  from: string;
  name: string | null;
  known: boolean;
  packets: number; days_heard: number;
  snr: number | null; rssi: number;
  quality: Quality; trend: Trend; trend_db: number | null;
  first: string; last: string;
}

/** Weakest SNR a radio can decode at spreading factor 7, which the USA/Canada preset uses. */
export const SNR_LIMIT_DB = -7.5;
const TREND_DAYS = 7;
/** Fewer packets than this in either week and a change is noise. */
const TREND_MIN_PACKETS = 20;
const TREND_MIN_DB = 2;

/** Split one station's links into identified ones and those known only by a one-byte ID, with the radio
 * each of those probably is: the only one this station also hears that starts the same way. Their packets
 * are not added to it, because one byte is shared by many nodes. */
export function splitShort(links: McLink[]): { main: McLink[]; short: { link: McLink; likely: string | null }[] } {
  const main = links.filter((l) => l.from.length > 2);
  return {
    main,
    short: links.filter((l) => l.from.length === 2).map((link) => {
      const m = main.filter((l) => l.from.startsWith(link.from));
      return { link, likely: m.length === 1 ? m[0]!.name : null };
    }),
  };
}

export function quality(snr: number | null): Quality {
  if (snr === null) return "unknown";
  const m = snr - SNR_LIMIT_DB;
  return m >= 10 ? "strong" : m >= 4 ? "fair" : "edge";
}

/** Average SNR of the last 7 days against the 7 before. `today` is YYYY-MM-DD, UTC. */
export function trendOf(days: LinkDay[], today: string): { trend: Trend; db: number | null } {
  const t0 = Date.parse(`${today}T00:00:00Z`);
  const w = [{ n: 0, s: 0 }, { n: 0, s: 0 }];
  for (const d of days) {
    const ago = Math.round((t0 - Date.parse(`${d.day}T00:00:00Z`)) / 86_400_000);
    const b = ago < 0 ? undefined : w[Math.floor(ago / TREND_DAYS)];
    if (b && d.snr_n > 0) { b.n += d.snr_n; b.s += d.snr_sum ?? 0; }
  }
  const [now, before] = w as [{ n: number; s: number }, { n: number; s: number }];
  if (now.n < TREND_MIN_PACKETS || before.n < TREND_MIN_PACKETS) return { trend: "unknown", db: null };
  const db = now.s / now.n - before.s / before.n;
  return { trend: db >= TREND_MIN_DB ? "better" : db <= -TREND_MIN_DB ? "worse" : "steady", db };
}

/** Fold daily rows into links. `radios` maps a hash or key to a radio only when it can be no other, so
 * a relay's 2-byte and 3-byte hashes join up, and a 1-byte hash shared by several nodes stays apart. */
export function buildLinks(rows: LinkDay[], radios: Map<string, Radio>, today: string): McLink[] {
  const groups = new Map<string, { radio: Radio | undefined; from: string; days: LinkDay[] }>();
  for (const r of rows) {
    const radio = radios.get(r.from);
    const from = radio?.pubkey ?? r.from;
    if (from === r.station) continue;
    const g = groups.get(`${r.station} ${from}`) ?? { radio, from, days: [] };
    g.days.push(r);
    groups.set(`${r.station} ${from}`, g);
  }
  return [...groups.values()].map(({ radio, from, days }): McLink => {
    const sum = (f: (d: LinkDay) => number) => days.reduce((a, d) => a + f(d), 0);
    const packets = sum((d) => d.n), snrN = sum((d) => d.snr_n);
    const snr = snrN > 0 ? sum((d) => d.snr_sum ?? 0) / snrN : null;
    const t = trendOf(days, today);
    return {
      station: days[0]!.station, from, name: radio?.name ?? null, known: !!radio || from.length === 64,
      packets, days_heard: new Set(days.map((d) => d.day)).size, snr, rssi: sum((d) => d.rssi_sum) / packets,
      quality: quality(snr), trend: t.trend, trend_db: t.db,
      first: days.map((d) => d.first).sort()[0]!, last: days.map((d) => d.last).sort().at(-1)!,
    };
  }).sort((a, b) => b.packets - a.packets);
}
