// Watches: a leader gets a DM when their troop writes (/bevaka).
//
// Discord's own "All messages" setting stops pushing to phones once a server
// passes 2 500 members; a DM does not. So a leader who wants to hear the troop
// asks the bot, and the bot sends a DM — thin on purpose (who, where, a link),
// and at most one per window (see Throttle in bevaka.js).
//
// What is watched is "the troop's channels", found the same way as for /tysta
// (troopChannels): #NN-djur-chat with its threads, and the posts in
// #NN-djur-ledarinfo. The bot sees nothing else on the server, so there is
// nothing else it could watch.
//
// State: the watch is an *empty member overwrite* for the leader in the troop
// chat (isWatch in mutes.js) — allow 0, deny 0. It changes nobody's access and
// Discord keeps it, so a restart loses nothing and the bot still stores
// nothing of its own. Only the throttle windows are in memory.
//
// Who may watch is decided twice: when the command is run, and again before
// every DM, against a freshly fetched member. A leader who has left the troop
// or the server is unwatched then, rather than told what a troop they no
// longer lead is doing.

import { ChannelType, OverwriteType, PermissionFlagsBits } from "discord.js";
import { Throttle, alreadyNotified, watchConfirmation, watchNotice, watchableTroops } from "./bevaka.js";
import { who } from "./eventlog.js";
import { isWatch, roleNames, troopChannels } from "./mutes.js";

/** Discord: "Cannot send messages to this user" — DMs from the server are off. */
const CANNOT_DM = 50007;
const UNKNOWN_MEMBER = 10007;
const UNKNOWN_USER = 10013;

/** Mentions are suppressed in every DM: a notice names people, it does not ping them. */
const dm = (content) => ({ content, allowedMentions: { parse: [] } });

export class WatchRegistry {
  /** `log(line)` writes to #server-logg (see eventlog.js); a no-op by default. */
  constructor(client, log = () => {}, { windowMs, setTimer, clearTimer, onNotice = () => {} } = {}) {
    this.client = client;
    this.log = log;
    /** Called once per DM notice delivered; counted in metrics. */
    this.onNotice = onNotice;
    this.throttle = new Throttle({
      windowMs,
      setTimer,
      clearTimer,
      send: (key, items) =>
        this.deliver(key, items).catch((error) => console.error(`Kunde inte leverera bevakningsnotis ${key}:`, error)),
    });
  }

  key(guildId, troop, userId) {
    return `${guildId}:${troop}:${userId}`;
  }

  /** User ids watching the troop, read off the chat's overwrites. */
  watchers(entry) {
    if (!entry?.chat) return [];
    const botId = this.client.user.id;
    return [...entry.chat.permissionOverwrites.cache.values()]
      .filter((overwrite) => isWatch(overwrite, botId))
      .map((overwrite) => overwrite.id);
  }

  /** How many watches the guild holds, for the startup line. */
  count(guild) {
    let total = 0;
    for (const entry of troopChannels(guild).values()) total += this.watchers(entry).length;
    return total;
  }

  /**
   * Turns the watch on. Returns "watching", "already", "foreign" (the leader
   * has a hand-written overwrite in the chat, which is not ours to replace) or
   * "no-dm" (the confirmation could not be delivered, so nothing was kept).
   */
  async watch(guild, { troop, user }) {
    const entry = troopChannels(guild).get(troop);
    if (!entry?.chat) throw new Error(`Hittar ingen chatt för avdelning ${troop}`);

    const existing = entry.chat.permissionOverwrites.cache.get(user.id);
    if (existing) return isWatch(existing, this.client.user.id) ? "already" : "foreign";

    // The marker first, the DM second: a DM that says "you are watching" must
    // never be followed by a failed write. The other way round is recoverable.
    await entry.chat.permissionOverwrites.create(
      user.id,
      {},
      { type: OverwriteType.Member, reason: "bevakning påslagen med /bevaka" },
    );
    try {
      await user.send(dm(watchConfirmation({ troop })));
    } catch (error) {
      await entry.chat.permissionOverwrites.delete(user.id, "bevakning ångrad: går inte att skicka DM");
      if (error?.code === CANNOT_DM) return "no-dm";
      throw error;
    }

    console.log(`🔔 avd ${troop}: ${user.id} bevakar`);
    this.log(`🔔 avd ${troop}: ${await who(guild, user.id)} bevakar avdelningens kanaler`);
    return "watching";
  }

  /** Removes the marker. Returns false if there was none. `cause` ends the log line. */
  async unwatch(guild, { troop, userId, cause }) {
    this.throttle.drop(this.key(guild.id, troop, userId));
    const chat = troopChannels(guild).get(troop)?.chat;
    const overwrite = chat?.permissionOverwrites.cache.get(userId);
    if (!overwrite || !isWatch(overwrite, this.client.user.id)) return false;

    await chat.permissionOverwrites.delete(userId, `bevakning avslutad: ${cause}`);
    console.log(`🔕 avd ${troop}: ${userId} bevakar inte längre (${cause})`);
    this.log(`🔕 avd ${troop}: ${await who(guild, userId)} bevakar inte längre — ${cause}`);
    return true;
  }

  /**
   * Removes every watch the user holds, whatever roles they have now — the way
   * out must work for someone who has since left the troop. Returns the troops.
   */
  async unwatchAll(guild, userId, cause) {
    const troops = [];
    for (const entry of troopChannels(guild).values()) {
      if (!this.watchers(entry).includes(userId)) continue;
      if (await this.unwatch(guild, { troop: entry.troop, userId, cause })) troops.push(entry.troop);
    }
    return troops.sort();
  }

  /** Every message the bot sees. Sorts out whose troop it is and who is watching. */
  handleMessage(message) {
    const guild = message.guild;
    // People only: system lines, webhooks and bots (the bot's own mute notices
    // among them) are not somebody writing in the troop.
    if (!guild || message.system || message.webhookId || message.author?.bot) return;

    const channel = message.channel;
    const base = channel.isThread() ? channel.parent : channel;
    if (!base) return;
    const entry = [...troopChannels(guild).values()].find((troop) => troop.channels.some((c) => c.id === base.id));
    const watchers = this.watchers(entry);
    if (watchers.length === 0) return;

    const item = {
      author: message.member?.displayName ?? message.author.displayName ?? message.author.username,
      channelId: channel.id,
      url: message.url,
      private: channel.type === ChannelType.PrivateThread,
    };
    const mentions = {
      troop: entry.troop,
      mentionsEveryone: message.mentions.everyone,
      mentionedUserIds: [...message.mentions.users.keys()],
      mentionedRoleNames: message.mentions.roles.map((role) => role.name),
    };
    for (const watcherId of watchers) {
      if (watcherId === message.author.id) continue;
      if (alreadyNotified({ watcherId, ...mentions })) continue;
      this.throttle.record(this.key(guild.id, entry.troop, watcherId), item);
    }
  }

  /** Sends one window's worth to one watcher — after checking they still may have it. */
  async deliver(key, items) {
    const [guildId, troop, userId] = key.split(":");
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) return;
    const entry = troopChannels(guild).get(troop);
    if (!this.watchers(entry).includes(userId)) {
      // Unwatched while the window was open; nothing more to say.
      this.throttle.drop(key);
      return;
    }

    let member;
    try {
      // force: without the Guild Members intent the cache is never refreshed,
      // and the roles are exactly what this decision rests on.
      member = await guild.members.fetch({ user: userId, force: true });
    } catch (error) {
      if (error?.code !== UNKNOWN_MEMBER && error?.code !== UNKNOWN_USER) throw error;
      await this.unwatch(guild, { troop, userId, cause: "har lämnat servern" });
      return;
    }
    if (!watchableTroops(roleNames(member)).includes(troop)) {
      await this.unwatch(guild, { troop, userId, cause: "är inte längre ledare i avdelningen" });
      return;
    }

    // A patrol thread is private. Leaders hold Manage Threads in the chat and
    // see them all (wsj27-infra, allow_patrol_threads); should that ever
    // change, a leader is not told about a thread they cannot open.
    const seesPrivate = entry.chat.permissionsFor(member)?.has(PermissionFlagsBits.ManageThreads) ?? false;
    const visible = items.filter((item) => !item.private || seesPrivate);
    if (visible.length === 0) return;

    try {
      await member.send(dm(watchNotice({ troop, items: visible })));
      this.onNotice();
    } catch (error) {
      if (error?.code !== CANNOT_DM) throw error;
      await this.unwatch(guild, { troop, userId, cause: "tar inte emot DM från boten" });
    }
  }
}
