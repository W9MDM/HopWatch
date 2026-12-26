import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { defangMentions, discordForwardPayload } from "../src/worker/apprise.ts";

// Someone on LongFast sent "@everyone" and the forward webhook pinged the whole Discord server.
test("mass, user and role mentions from the mesh are broken but stay readable", () => {
  for (const t of ["At least you cant @everyone lol", "@here now", "@EVERYONE", "<@123456789012345678>", "<@!123456789012345678>", "<@&123456789012345678>"]) {
    const out = defangMentions(t);
    assert.doesNotMatch(out, /@(everyone|here)|<@[!&]?\d/i, t);
    assert.equal(out.replaceAll("​", ""), t);
  }
});

test("ordinary text, callsigns and email addresses are left alone", () => {
  for (const t of ["W9MDM: 73 from Portage", "mail me at a@example.com", "meet @ the tower", "\u{1F4E1} node <3"]) assert.equal(defangMentions(t), t);
});

test("Discord forwards tell Discord to ignore every mention", () => {
  assert.deepEqual(discordForwardPayload("hi"), { content: "hi", allowed_mentions: { parse: [] } });
});

test("notify defangs before either sender runs, and no Discord post skips allowed_mentions", () => {
  const src = readFileSync(new URL("../src/worker/apprise.ts", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("export async function notify("));
  assert.ok(fn.indexOf("defangMentions(raw.body)") > 0 && fn.indexOf("defangMentions(raw.body)") < fn.indexOf("hasCli()"));
  assert.doesNotMatch(src, /\{ content \}\)/);
});
