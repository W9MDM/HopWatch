import { test } from "node:test";
import assert from "node:assert/strict";
import { activePopup, parseInline, parsePopupBody } from "../src/lib/popupmd.ts";

const base = { enabled: true, id: "bf", title: "Deals", until: "", body: "hello" };

test("popup is off unless enabled and non-empty", () => {
  assert.equal(activePopup(undefined), null);
  assert.equal(activePopup({ ...base, enabled: false }), null);
  assert.equal(activePopup({ ...base, body: "   " }), null);
  assert.deepEqual(activePopup(base), { id: "bf", title: "Deals", body: "hello" });
  assert.equal(activePopup({ ...base, id: " " })?.id, "popup");
});

test("until is inclusive and UTC; a malformed date never hides it", () => {
  const p = { ...base, until: "2026-12-01" };
  assert.ok(activePopup(p, new Date("2026-12-01T23:59:00Z")));
  assert.equal(activePopup(p, new Date("2026-12-02T00:00:00Z")), null);
  assert.ok(activePopup({ ...base, until: "Dec 1" }, new Date("2030-01-01T00:00:00Z")));
});

test("inline: bold, strike, http(s) links only", () => {
  assert.deepEqual(parseInline("a **b** ~~c~~ [d](https://x.test/p?tag=1)"), [
    { t: "text", v: "a " }, { t: "b", v: "b" }, { t: "text", v: " " }, { t: "del", v: "c" },
    { t: "text", v: " " }, { t: "a", v: "d", href: "https://x.test/p?tag=1" },
  ]);
  // A javascript: link is not a link: it stays literal text.
  assert.deepEqual(parseInline("[x](javascript:alert(1))"), [{ t: "text", v: "[x](javascript:alert(1))" }]);
  // A lone tilde (e.g. "~906 MHz") is not a strike.
  assert.deepEqual(parseInline("~906 MHz"), [{ t: "text", v: "~906 MHz" }]);
});

test("blocks: headings, bullet lists, paragraphs; HTML stays text", () => {
  const b = parsePopupBody("Intro line\nmore\n\n### Nodes\n- one\n- **two**\n\n<b>x</b>");
  assert.equal(b.length, 4);
  assert.deepEqual(b[0], { t: "p", c: [{ t: "text", v: "Intro line more" }] });
  assert.deepEqual(b[1], { t: "h", c: [{ t: "text", v: "Nodes" }] });
  const ul = b[2];
  assert.ok(ul && ul.t === "ul");
  assert.equal(ul.items.length, 2);
  assert.deepEqual(b[3], { t: "p", c: [{ t: "text", v: "<b>x</b>" }] });
});
