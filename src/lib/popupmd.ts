// Site popup (server.ui.popup): the expiry rule and a deliberately tiny markdown subset.
// The body is parsed into plain data and rendered as React elements, so nothing an admin types
// can become markup or script: there is no HTML path at all. Links are http(s) only.

export type Inline =
  | { t: "text"; v: string }
  | { t: "b"; v: string }
  | { t: "del"; v: string }
  | { t: "a"; v: string; href: string };

export type Block =
  | { t: "h"; c: Inline[] }
  | { t: "p"; c: Inline[] }
  | { t: "ul"; items: Inline[][] };

export interface PopupConfig { enabled: boolean; id: string; title: string; until: string; body: string }

// The popup to render now, or null. Expiry is checked server-side, so a lapsed popup disappears
// on its own. `until` is inclusive (the popup still shows on that UTC day).
export function activePopup(p: PopupConfig | undefined, now = new Date()): { id: string; title: string; body: string } | null {
  if (!p || !p.enabled) return null;
  const body = (p.body ?? "").trim();
  if (!body) return null;
  const until = (p.until ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(until) && now.toISOString().slice(0, 10) > until) return null;
  return { id: (p.id ?? "").trim() || "popup", title: (p.title ?? "").trim(), body };
}

const INLINE = /\*\*(.+?)\*\*|~~(.+?)~~|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of s.matchAll(INLINE)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ t: "text", v: s.slice(last, i) });
    if (m[1] !== undefined) out.push({ t: "b", v: m[1] });
    else if (m[2] !== undefined) out.push({ t: "del", v: m[2] });
    else out.push({ t: "a", v: m[3] ?? "", href: m[4] ?? "" });
    last = i + m[0].length;
  }
  if (last < s.length) out.push({ t: "text", v: s.slice(last) });
  return out;
}

export function parsePopupBody(md: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: Inline[][] | null = null;
  const flushPara = () => {
    if (para.length) blocks.push({ t: "p", c: parseInline(para.join(" ")) });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push({ t: "ul", items: list });
    list = null;
  };
  for (const raw of md.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) { flushPara(); flushList(); continue; }
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) { flushPara(); flushList(); blocks.push({ t: "h", c: parseInline(h[1] ?? "") }); continue; }
    const li = /^[-*]\s+(.*)$/.exec(line);
    if (li) { flushPara(); (list ??= []).push(parseInline(li[1] ?? "")); continue; }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return blocks;
}
