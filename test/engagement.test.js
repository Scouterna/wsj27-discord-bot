import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AREA_LABELS,
  ActivityTracker,
  TroopLookup,
  activityRows,
  areaOf,
  channelArea,
  countsAsActivity,
} from "../src/engagement.js";

const DAY = 24 * 60 * 60 * 1000;

test("the category names wsj27-infra creates map to their areas", () => {
  assert.equal(areaOf("Avdelningar"), "avdelningar");
  assert.equal(areaOf("Avdelning 1-26"), "avdelningar");
  assert.equal(areaOf("IST"), "ist");
  assert.equal(areaOf("IST-patruller Rundresa"), "ist");
  assert.equal(areaOf("Ledarinfo"), "ledare");
  assert.equal(areaOf("CMT"), "cmt");
  assert.equal(areaOf("Välkommen"), "valkommen");
});

test("an unknown category is ovrigt, and no category is its own label", () => {
  assert.equal(areaOf("Något nytt"), "ovrigt");
  assert.equal(areaOf(null), "utan_kategori");
});

test("a thread counts towards its parent channel's category", () => {
  const chat = { isThread: () => false, parent: { name: "IST" } };
  const thread = { isThread: () => true, parent: chat };
  assert.equal(channelArea(thread), "ist");
  assert.equal(channelArea(chat), "ist");
});

test("bots, webhooks, system messages and DMs are not activity", () => {
  const base = { guild: {}, author: { bot: false }, webhookId: null, system: false };
  assert.equal(countsAsActivity(base), true);
  assert.equal(countsAsActivity({ ...base, author: { bot: true } }), false);
  assert.equal(countsAsActivity({ ...base, webhookId: "w" }), false);
  assert.equal(countsAsActivity({ ...base, system: true }), false);
  assert.equal(countsAsActivity({ ...base, guild: null }), false);
});

test("unique members per group, within each window", () => {
  let now = 10 * DAY;
  const t = new ActivityTracker({ now: () => now });
  t.record("u1", ["area:alla", "area:ist"]);
  t.record("u1", ["area:alla", "area:ist"]); // the same person twice is one
  t.record("u2", ["area:alla", "area:cmt"]);
  now += 2 * DAY;
  t.record("u3", ["area:alla", "area:ist"]);

  assert.deepEqual(Object.fromEntries(t.counts(DAY)), { "area:alla": 1, "area:ist": 1, "area:cmt": 0 });
  assert.deepEqual(Object.fromEntries(t.counts(7 * DAY)), { "area:alla": 3, "area:ist": 2, "area:cmt": 1 });
});

test("anyone not seen within the horizon is forgotten", () => {
  let now = 0;
  const t = new ActivityTracker({ now: () => now, horizonMs: 7 * DAY });
  t.record("u1", ["area:alla"]);
  now = 8 * DAY;
  assert.deepEqual(Object.fromEntries(t.counts(7 * DAY)), {});
  assert.equal(t.groups.size, 0);
});

test("the troop lookup follows threads to their chat and is cached for its ttl", () => {
  let now = 0;
  let reads = 0;
  const read = () => {
    reads += 1;
    return new Map([["07", { troop: "07", channels: [{ id: "chat-07" }, { id: "info-07" }] }]]);
  };
  const lookup = new TroopLookup({ now: () => now, ttlMs: 1000, read });
  const guild = { id: "g" };
  const chat = { id: "chat-07", isThread: () => false };
  const thread = { id: "t", isThread: () => true, parent: chat };

  assert.equal(lookup.troopOf(guild, chat), "07");
  assert.equal(lookup.troopOf(guild, thread), "07");
  assert.equal(lookup.troopOf(guild, { id: "elsewhere", isThread: () => false }), null);
  assert.equal(reads, 1);
  now = 2000;
  lookup.troopOf(guild, chat);
  assert.equal(reads, 2);
});

test("every area and every known troop reports 0 before anyone writes — no missing series", () => {
  const t = new ActivityTracker({ now: () => 0 });
  const { areaRows, troopRows } = activityRows(t, ["01", "02"]);
  assert.equal(areaRows.length, 2 * (1 + AREA_LABELS.length));
  assert.ok(areaRows.every((r) => r.value === 0));
  assert.deepEqual(
    troopRows.map((r) => `${r.labels.troop}/${r.labels.window}=${r.value}`),
    ["01/1d=0", "02/1d=0", "01/7d=0", "02/7d=0"],
  );
});

test("activity fills the rows, and a troop outside the known list still appears", () => {
  const t = new ActivityTracker({ now: () => 0 });
  t.record("u1", ["area:alla", "area:ist", "troop:09"]);
  const { areaRows, troopRows } = activityRows(t, ["01"]);
  const area = (a, w) => areaRows.find((r) => r.labels.area === a && r.labels.window === w).value;
  assert.equal(area("alla", "1d"), 1);
  assert.equal(area("ist", "7d"), 1);
  assert.equal(area("cmt", "7d"), 0);
  assert.equal(troopRows.find((r) => r.labels.troop === "09" && r.labels.window === "7d").value, 1);
  assert.equal(troopRows.find((r) => r.labels.troop === "01" && r.labels.window === "7d").value, 0);
});
