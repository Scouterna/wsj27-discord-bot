// Engagement: how much the server is used, as counts for the Grafana dashboard.
//
// The bot already receives every message event (GuildMessages, for /bevaka),
// so counting costs nothing new: no extra intent and no message content. What
// is counted is *that* someone wrote, and where — never what, and never who.
// A user id is held in memory only for as long as it takes to count unique
// active members, and never leaves the process.
//
// "Where" is an area, read off the channel's category name. The categories are
// created by wsj27-infra (discord/channels_*.tf); a category renamed there
// lands in `ovrigt` here until AREAS below is updated to match.

import { troopChannels } from "./mutes.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The label for everything at once, alongside the per-area ones. */
export const ALL = "alla";

/** Category name → area label. First match wins; ASCII labels on purpose. */
const AREAS = [
  [/^avdelning/i, "avdelningar"], // "Avdelningar", "Avdelning 1-26"
  [/^ist/i, "ist"], // "IST", "IST-patruller …"
  [/^ledar/i, "ledare"], // "Ledarinfo"
  [/^cmt\b/i, "cmt"],
  [/^välkommen/i, "valkommen"],
];

/**
 * Every area label areaOf can return. The counters are created at zero for
 * each, so a quiet area reads 0 on the dashboard rather than "No data".
 */
export const AREA_LABELS = [...AREAS.map(([, area]) => area), "ovrigt", "utan_kategori"];

export function areaOf(categoryName) {
  if (!categoryName) return "utan_kategori";
  for (const [pattern, area] of AREAS) if (pattern.test(categoryName)) return area;
  return "ovrigt";
}

/** The channel a message counts towards: a thread or forum post counts as its parent. */
export function baseChannel(channel) {
  return channel?.isThread?.() ? channel.parent : channel;
}

/** The area of a channel (or of a thread, through its parent). */
export function channelArea(channel) {
  return areaOf(baseChannel(channel)?.parent?.name);
}

/** Only people count: not bots, webhooks or Discord's own system messages. */
export function countsAsActivity(message) {
  return Boolean(message.guild) && !message.author?.bot && !message.webhookId && !message.system;
}

/**
 * Channel id → troop number, from the same rule /tysta uses (troopChannels).
 * Rebuilt at most every `ttlMs`: it walks every channel and role, and messages
 * arrive far more often than the troop channels change.
 */
export class TroopLookup {
  constructor({ ttlMs = 5 * 60 * 1000, now = Date.now, read = troopChannels } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.read = read;
    /** guild id → { at, byChannel } */
    this.cache = new Map();
  }

  troopOf(guild, channel) {
    const base = baseChannel(channel);
    if (!guild || !base) return null;
    let hit = this.cache.get(guild.id);
    if (!hit || this.now() - hit.at > this.ttlMs) {
      const byChannel = new Map();
      for (const entry of this.read(guild).values()) {
        for (const c of entry.channels) byChannel.set(c.id, entry.troop);
      }
      hit = { at: this.now(), byChannel };
      this.cache.set(guild.id, hit);
    }
    return hit.byChannel.get(base.id) ?? null;
  }
}

/**
 * Unique active members per group, over a sliding window.
 *
 * In memory only, so a restart starts every window from zero: for a week after
 * a restart the 7-day figure is too low. Accepted — the alternative is storing
 * user ids, which the bot deliberately does not do.
 */
export class ActivityTracker {
  constructor({ horizonMs = 7 * DAY_MS, now = Date.now } = {}) {
    this.horizonMs = horizonMs;
    this.now = now;
    /** group → Map(userId → last seen, ms) */
    this.groups = new Map();
  }

  record(userId, groups) {
    const at = this.now();
    for (const group of groups) {
      if (!this.groups.has(group)) this.groups.set(group, new Map());
      this.groups.get(group).set(userId, at);
    }
  }

  /** Drops everyone not seen within the horizon; nothing older is ever asked for. */
  prune() {
    const cutoff = this.now() - this.horizonMs;
    for (const [group, seen] of this.groups) {
      for (const [userId, at] of seen) if (at < cutoff) seen.delete(userId);
      if (seen.size === 0) this.groups.delete(group);
    }
  }

  /** group → how many were active within `windowMs`. */
  counts(windowMs) {
    this.prune();
    const cutoff = this.now() - windowMs;
    const out = new Map();
    for (const [group, seen] of this.groups) {
      let n = 0;
      for (const at of seen.values()) if (at >= cutoff) n += 1;
      out.set(group, n);
    }
    return out;
  }
}

export const WINDOWS = [
  ["1d", DAY_MS],
  ["7d", 7 * DAY_MS],
];

/**
 * Gauge rows for the active-member metrics. Every area, and `alla`, gets a row
 * in every window even when nobody has written there: zero is an answer, a
 * missing series is not. The same for every troop in `knownTroops`, plus any
 * troop someone has written in.
 */
export function activityRows(tracker, knownTroops = []) {
  const areaRows = [];
  const troopRows = [];
  for (const [window, ms] of WINDOWS) {
    const counts = tracker.counts(ms);
    for (const area of [ALL, ...AREA_LABELS]) {
      areaRows.push({ labels: { area, window }, value: counts.get(`area:${area}`) ?? 0 });
    }
    const troops = new Set(knownTroops);
    for (const group of counts.keys()) if (group.startsWith("troop:")) troops.add(group.slice("troop:".length));
    for (const troop of troops) {
      troopRows.push({ labels: { troop, window }, value: counts.get(`troop:${troop}`) ?? 0 });
    }
  }
  return { areaRows, troopRows };
}
