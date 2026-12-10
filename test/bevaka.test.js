import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Throttle,
  WATCH_WINDOW_MS,
  alreadyNotified,
  watchConfirmation,
  watchNotice,
  watchReply,
  watchableTroops,
} from "../src/bevaka.js";

test("only the troops a member leads can be watched", () => {
  assert.deepEqual(watchableTroops(["Ledare-12", "Avdelningsledare", "Scout"]), ["12"]);
  assert.deepEqual(watchableTroops(["Ledare-30", "Ledare-07"]), ["07", "30"]);
  assert.deepEqual(watchableTroops(["Deltagare-12", "Scout"]), []);
  assert.deepEqual(watchableTroops(["CMT", "Avdelningssupport"]), []);
});

test("a message Discord already pushes is not sent again as a DM", () => {
  const base = {
    watcherId: "leader",
    troop: "12",
    mentionsEveryone: false,
    mentionedUserIds: [],
    mentionedRoleNames: [],
  };
  assert.equal(alreadyNotified(base), false);
  assert.equal(alreadyNotified({ ...base, mentionsEveryone: true }), true);
  assert.equal(alreadyNotified({ ...base, mentionedUserIds: ["someone", "leader"] }), true);
  assert.equal(alreadyNotified({ ...base, mentionedRoleNames: ["Ledare-12"] }), true);
  assert.equal(alreadyNotified({ ...base, mentionedRoleNames: ["Ledare-13", "Deltagare-12"] }), false);
});

test("one message is named: who, where and a link — never what was written", () => {
  const text = watchNotice({
    troop: "12",
    items: [{ author: "Kim *K*", channelId: "111", url: "https://discord.com/channels/1/111/5" }],
  });
  assert.equal(text, "🔔 **Kim \\*K\\*** skrev i <#111>: https://discord.com/channels/1/111/5");
});

test("several messages are counted, and the link goes to the first", () => {
  const items = [1, 2, 3].map((n) => ({
    author: "Kim",
    channelId: "111",
    url: `https://discord.com/channels/1/111/${n}`,
  }));
  const text = watchNotice({ troop: "12", items });
  assert.match(text, /^🔔 3 nya meddelanden i avdelning 12 /);
  assert.ok(text.endsWith("https://discord.com/channels/1/111/1"));
});

test("the confirmation says which troop, how often, and how to stop", () => {
  const text = watchConfirmation({ troop: "12" });
  assert.match(text, /avdelning 12/);
  assert.match(text, new RegExp(`var ${WATCH_WINDOW_MS / 60000}:e minut`));
  assert.match(text, /\/sluta-bevaka/);
});

test("every outcome of /bevaka has an answer, and an unknown one is a bug", () => {
  for (const outcome of ["watching", "already", "no-dm", "foreign"]) {
    assert.match(watchReply(outcome, "12"), /12/);
  }
  assert.match(watchReply("no-dm", "12"), /direktmeddelanden/i);
  assert.throws(() => watchReply("something-else", "12"));
});

// --- Throttle ---------------------------------------------------------------

function fakeTimers() {
  const timers = [];
  return {
    setTimer(fn, ms) {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer(timer) {
      timer.cleared = true;
    },
    /** Let the oldest window run out. */
    fire() {
      const timer = timers.shift();
      if (!timer.cleared) timer.fn();
    },
    get pending() {
      return timers.filter((t) => !t.cleared).length;
    },
    timers,
  };
}

function throttle() {
  const sent = [];
  const timers = fakeTimers();
  const t = new Throttle({
    windowMs: 1000,
    send: (key, items) => sent.push({ key, items }),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  return { t, sent, timers };
}

test("the first message goes out at once and opens a window", () => {
  const { t, sent, timers } = throttle();
  t.record("a", 1);
  assert.deepEqual(sent, [{ key: "a", items: [1] }]);
  assert.equal(timers.pending, 1);
  assert.equal(timers.timers[0].ms, 1000);
});

test("what arrives while the window is open goes out together when it closes", () => {
  const { t, sent, timers } = throttle();
  t.record("a", 1);
  t.record("a", 2);
  t.record("a", 3);
  assert.equal(sent.length, 1, "held, not sent one by one");

  timers.fire();
  assert.deepEqual(sent[1], { key: "a", items: [2, 3] });
  assert.equal(timers.pending, 1, "a summary opens the next window");

  t.record("a", 4);
  assert.equal(sent.length, 2, "and that window holds too");
});

test("a window that saw nothing just closes, so the next message is immediate again", () => {
  const { t, sent, timers } = throttle();
  t.record("a", 1);
  timers.fire();
  assert.equal(sent.length, 1);
  assert.equal(timers.pending, 0);

  t.record("a", 2);
  assert.deepEqual(sent[1], { key: "a", items: [2] });
});

test("each watcher and troop has a window of its own", () => {
  const { t, sent } = throttle();
  t.record("a", 1);
  t.record("b", 1);
  assert.deepEqual(
    sent.map((s) => s.key),
    ["a", "b"],
  );
});

test("drop forgets what was held and stops the timer", () => {
  const { t, sent, timers } = throttle();
  t.record("a", 1);
  t.record("a", 2);
  t.drop("a");
  assert.equal(timers.pending, 0);
  timers.fire();
  assert.equal(sent.length, 1, "the held message is never sent");
});
