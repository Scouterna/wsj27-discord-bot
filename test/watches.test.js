import { test } from "node:test";
import assert from "node:assert/strict";
import { ChannelType, OverwriteType, PermissionFlagsBits } from "discord.js";
import { MUTE_DENY_BITS, isWatch } from "../src/mutes.js";
import { WatchRegistry } from "../src/watches.js";

const BOT_ID = "bot";
const TROOP = "12";

// The registry writes a line to stdout for every watch begun or ended, and
// each starts with an emoji. Node's test runner (seen on 24.18) reads a test
// file's stdout as its own events mixed with plain output, and when a plain
// line that begins with a multi-byte character lands right behind an event in
// the same chunk it takes the line for an event too: the whole file fails with
// "Unable to deserialize cloned data", some runs and not others. The lines are
// not what is tested here, so they are dropped.
console.log = () => {};

const watchOverwrite = (id) => ({ id, type: OverwriteType.Member, allow: { bitfield: 0n }, deny: { bitfield: 0n } });

function fakeChannel({ id, type, roleIds }) {
  const cache = new Map();
  for (const roleId of roleIds) {
    cache.set(roleId, {
      id: roleId,
      type: OverwriteType.Role,
      allow: { bitfield: PermissionFlagsBits.ViewChannel, has: (bit) => bit === PermissionFlagsBits.ViewChannel },
      deny: { bitfield: 0n },
    });
  }
  return {
    id,
    type,
    isThread: () => false,
    manageThreads: true,
    permissionsFor() {
      return { has: (bit) => bit !== PermissionFlagsBits.ManageThreads || this.manageThreads };
    },
    permissionOverwrites: {
      cache,
      creates: [],
      deletes: [],
      async create(target, options, overwriteOptions) {
        this.creates.push({ target, options, overwriteOptions });
        cache.set(target, watchOverwrite(target));
      },
      async delete(target) {
        this.deletes.push(target);
        cache.delete(target);
      },
    },
  };
}

/** A person: `send` is their DMs, `blocked` makes Discord refuse them. */
function person(id, roles, { blocked = false } = {}) {
  const dms = [];
  return {
    id,
    dms,
    displayName: `Namn-${id}`,
    roles: { cache: roles.map((name) => ({ name })) },
    async send(payload) {
      if (blocked) throw Object.assign(new Error("Cannot send messages to this user"), { code: 50007 });
      assert.deepEqual(payload.allowedMentions, { parse: [] }, "a DM never pings");
      dms.push(payload.content);
    },
  };
}

function setup({ people = [person("leader", ["Ledare-12"])] } = {}) {
  const roles = new Map();
  for (const name of ["Deltagare-12", "Ledare-12"]) roles.set(`role-${name}`, { id: `role-${name}`, name });
  const chat = fakeChannel({
    id: "chat-12",
    type: ChannelType.GuildText,
    roleIds: ["role-Deltagare-12", "role-Ledare-12"],
  });
  const forum = fakeChannel({ id: "forum-12", type: ChannelType.GuildForum, roleIds: ["role-Deltagare-12"] });
  const internal = fakeChannel({ id: "internt-12", type: ChannelType.GuildText, roleIds: ["role-Ledare-12"] });
  const members = new Map(people.map((p) => [p.id, p]));
  const guild = {
    id: "guild",
    roles: { cache: roles },
    channels: { cache: new Map([chat, forum, internal].map((c) => [c.id, c])) },
    members: {
      // who() asks with a bare id, deliver() with { user, force }.
      async fetch(query) {
        const id = typeof query === "string" ? query : query.user;
        const member = members.get(id);
        if (!member) throw Object.assign(new Error("Unknown Member"), { code: 10007 });
        return member;
      },
    },
  };
  const client = { user: { id: BOT_ID }, guilds: { cache: new Map([[guild.id, guild]]) } };

  const lines = [];
  const timers = [];
  const registry = new WatchRegistry(client, (line) => lines.push(line), {
    setTimer: (fn) => {
      timers.push(fn);
      return {};
    },
    clearTimer: () => {},
  });
  return { guild, chat, forum, internal, members, registry, lines, closeWindow: () => timers.shift()() };
}

let messageId = 0;
function message(
  guild,
  channel,
  { authorId = "kid", bot = false, system = false, everyone = false, users = [], roles = [] } = {},
) {
  messageId += 1;
  return {
    id: `m${messageId}`,
    guild,
    system,
    webhookId: null,
    author: { id: authorId, bot, username: authorId },
    member: { displayName: `Namn-${authorId}` },
    channel,
    url: `https://discord.com/channels/guild/${channel.id}/m${messageId}`,
    mentions: { everyone, users: new Map(users.map((id) => [id, {}])), roles: roles.map((name) => ({ name })) },
  };
}

/** Deliveries run detached from handleMessage; let them finish. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

// --- the marker --------------------------------------------------------------

test("a watch is an empty member overwrite — nothing else has that shape", () => {
  assert.equal(isWatch(watchOverwrite("leader"), BOT_ID), true);
  assert.equal(isWatch(watchOverwrite(BOT_ID), BOT_ID), false, "never the bot's own");
  assert.equal(isWatch({ ...watchOverwrite("role"), type: OverwriteType.Role }, BOT_ID), false);
  assert.equal(isWatch({ ...watchOverwrite("kid"), deny: { bitfield: MUTE_DENY_BITS } }, BOT_ID), false, "a mute");
  assert.equal(isWatch({ ...watchOverwrite("x"), allow: { bitfield: 1024n } }, BOT_ID), false, "a human's");
});

// --- /bevaka and /sluta-bevaka ----------------------------------------------

test("watch marks the leader in the chat only, confirms by DM and logs it", async () => {
  const { guild, chat, forum, members, registry, lines } = setup();
  const leader = members.get("leader");

  assert.equal(await registry.watch(guild, { troop: TROOP, user: leader }), "watching");

  assert.equal(chat.permissionOverwrites.creates.length, 1);
  const { target, options, overwriteOptions } = chat.permissionOverwrites.creates[0];
  assert.equal(target, "leader");
  assert.deepEqual(options, {}, "allows nothing, denies nothing");
  assert.equal(overwriteOptions.type, OverwriteType.Member);
  assert.equal(forum.permissionOverwrites.creates.length, 0);
  assert.equal(leader.dms.length, 1);
  assert.match(leader.dms[0], /^🔔 Du bevakar avdelning 12/);
  assert.deepEqual(lines, ["🔔 avd 12: **Namn-leader** bevakar avdelningens kanaler"]);
  assert.equal(registry.count(guild), 1);
});

test("watching twice changes nothing", async () => {
  const { guild, chat, members, registry } = setup();
  const leader = members.get("leader");
  await registry.watch(guild, { troop: TROOP, user: leader });

  assert.equal(await registry.watch(guild, { troop: TROOP, user: leader }), "already");
  assert.equal(chat.permissionOverwrites.creates.length, 1);
  assert.equal(leader.dms.length, 1);
});

test("a leader the bot cannot DM is not left watching", async () => {
  const leader = person("leader", ["Ledare-12"], { blocked: true });
  const { guild, chat, registry, lines } = setup({ people: [leader] });

  assert.equal(await registry.watch(guild, { troop: TROOP, user: leader }), "no-dm");
  assert.deepEqual(chat.permissionOverwrites.deletes, ["leader"]);
  assert.equal(registry.count(guild), 0);
  assert.deepEqual(lines, []);
});

test("a hand-written overwrite for the leader is left alone", async () => {
  const { guild, chat, members, registry } = setup();
  chat.permissionOverwrites.cache.set("leader", { ...watchOverwrite("leader"), allow: { bitfield: 1024n } });

  assert.equal(await registry.watch(guild, { troop: TROOP, user: members.get("leader") }), "foreign");
  assert.equal(chat.permissionOverwrites.creates.length, 0);
  assert.equal(chat.permissionOverwrites.deletes.length, 0);
});

test("unwatchAll removes the marker and says which troops; nothing to remove is an empty list", async () => {
  const { guild, chat, members, registry, lines } = setup();
  await registry.watch(guild, { troop: TROOP, user: members.get("leader") });

  assert.deepEqual(await registry.unwatchAll(guild, "leader", "avslutad med /sluta-bevaka"), [TROOP]);
  assert.deepEqual(chat.permissionOverwrites.deletes, ["leader"]);
  assert.equal(lines.at(-1), "🔕 avd 12: **Namn-leader** bevakar inte längre — avslutad med /sluta-bevaka");

  assert.deepEqual(await registry.unwatchAll(guild, "leader", "avslutad med /sluta-bevaka"), []);
});

// --- messages ---------------------------------------------------------------

async function watching(options) {
  const world = setup(options);
  const leader = world.members.get("leader");
  await world.registry.watch(world.guild, { troop: TROOP, user: leader });
  leader.dms.length = 0;
  return { ...world, leader };
}

test("a message in the chat reaches the watcher at once, the rest of the window as one summary", async () => {
  const { guild, chat, registry, leader, closeWindow } = await watching();

  registry.handleMessage(message(guild, chat));
  await settle();
  assert.equal(leader.dms.length, 1);
  assert.match(
    leader.dms[0],
    /^🔔 \*\*Namn-kid\*\* skrev i <#chat-12>: https:\/\/discord\.com\/channels\/guild\/chat-12\/m\d+$/,
  );

  registry.handleMessage(message(guild, chat));
  registry.handleMessage(message(guild, chat));
  await settle();
  assert.equal(leader.dms.length, 1, "held while the window is open");

  closeWindow();
  await settle();
  assert.equal(leader.dms.length, 2);
  assert.match(leader.dms[1], /^🔔 2 nya meddelanden i avdelning 12 /);
});

test("threads in the chat and posts in the forum are the troop's too; the leaders' own channel is not", async () => {
  const { guild, chat, forum, internal, registry, leader, closeWindow } = await watching();
  const patrol = { id: "patrol-thread", type: ChannelType.PrivateThread, isThread: () => true, parent: chat };
  const post = { id: "forum-post", type: ChannelType.PublicThread, isThread: () => true, parent: forum };

  registry.handleMessage(message(guild, patrol));
  await settle();
  assert.match(leader.dms[0], /<#patrol-thread>/);

  registry.handleMessage(message(guild, post));
  registry.handleMessage(message(guild, internal));
  closeWindow();
  await settle();
  assert.equal(leader.dms.length, 2);
  assert.match(leader.dms[1], /<#forum-post>/, "one held message, and it is the forum post");
});

test("no DM for the watcher's own message, a bot's, a system line, or one Discord already pushes", async () => {
  const { guild, chat, registry, leader } = await watching();

  registry.handleMessage(message(guild, chat, { authorId: "leader" }));
  registry.handleMessage(message(guild, chat, { bot: true }));
  registry.handleMessage(message(guild, chat, { system: true }));
  registry.handleMessage(message(guild, chat, { everyone: true }));
  registry.handleMessage(message(guild, chat, { users: ["leader"] }));
  registry.handleMessage(message(guild, chat, { roles: ["Ledare-12"] }));
  await settle();
  assert.deepEqual(leader.dms, []);

  registry.handleMessage(message(guild, chat, { roles: ["Ledare-13"] }));
  await settle();
  assert.equal(leader.dms.length, 1, "another troop's role is not a notification for this leader");
});

test("nobody watching, nothing sent", async () => {
  const { guild, chat, members, registry } = setup();
  registry.handleMessage(message(guild, chat));
  await settle();
  assert.deepEqual(members.get("leader").dms, []);
});

// --- the check before every DM ------------------------------------------------

test("a leader who no longer leads the troop is unwatched instead of notified", async () => {
  const { guild, chat, registry, leader, lines } = await watching();
  leader.roles.cache = [{ name: "Ledare-13" }];

  registry.handleMessage(message(guild, chat));
  await settle();
  assert.deepEqual(leader.dms, []);
  assert.deepEqual(chat.permissionOverwrites.deletes, ["leader"]);
  assert.equal(lines.at(-1), "🔕 avd 12: **Namn-leader** bevakar inte längre — är inte längre ledare i avdelningen");
});

test("a leader who left the server is unwatched", async () => {
  const { guild, chat, members, registry, lines } = await watching();
  members.delete("leader");

  registry.handleMessage(message(guild, chat));
  await settle();
  assert.deepEqual(chat.permissionOverwrites.deletes, ["leader"]);
  assert.equal(lines.at(-1), "🔕 avd 12: `leader` bevakar inte längre — har lämnat servern");
});

test("a leader who has since closed their DMs is unwatched", async () => {
  const { guild, chat, registry, leader, lines } = await watching();
  leader.send = async () => {
    throw Object.assign(new Error("Cannot send messages to this user"), { code: 50007 });
  };

  registry.handleMessage(message(guild, chat));
  await settle();
  assert.deepEqual(chat.permissionOverwrites.deletes, ["leader"]);
  assert.match(lines.at(-1), /tar inte emot DM från boten$/);
});

test("a private thread the leader cannot open is not mentioned to them", async () => {
  const { guild, chat, registry, leader } = await watching();
  chat.manageThreads = false;
  const patrol = { id: "patrol-thread", type: ChannelType.PrivateThread, isThread: () => true, parent: chat };

  registry.handleMessage(message(guild, patrol));
  await settle();
  assert.deepEqual(leader.dms, []);
  assert.equal(chat.permissionOverwrites.deletes.length, 0, "still watching — only this message is skipped");
});

test("a marker removed while the window was open ends the notices quietly", async () => {
  const { guild, chat, registry, leader, closeWindow } = await watching();
  registry.handleMessage(message(guild, chat));
  registry.handleMessage(message(guild, chat));
  await settle();
  chat.permissionOverwrites.cache.delete("leader");

  closeWindow();
  await settle();
  assert.equal(leader.dms.length, 1, "the summary is not sent");
});
