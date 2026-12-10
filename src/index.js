import { Client, GatewayIntentBits, ActivityType, ChannelType, MessageFlags } from "discord.js";
import dotenv from "dotenv";
import { ForeignOverwriteError, MuteRegistry, leaderTroops, roleNames, troopChannels } from "./mutes.js";
import { authorize, durationMs, formatRemaining } from "./tysta.js";
import { reopen, shouldReopen, sweep, troopChatIds } from "./threads.js";
import { createEventLog, who } from "./eventlog.js";
import { watchReply, watchableTroops } from "./bevaka.js";
import { WatchRegistry } from "./watches.js";
import { Registry, serveMetrics } from "./metrics.js";
import {
  ALL,
  AREA_LABELS,
  ActivityTracker,
  TroopLookup,
  activityRows,
  channelArea,
  countsAsActivity,
} from "./engagement.js";

dotenv.config();

const { DISCORD_TOKEN, LOG_CHANNEL_ID, METRICS_PORT } = process.env;

if (!DISCORD_TOKEN) {
  console.error("Missing DISCORD_TOKEN in environment variables");
  process.exit(1);
}

const client = new Client({
  // GuildMessages is for /bevaka: that a message was written, by whom and
  // where. Not MessageContent — the bot never sees what anyone wrote.
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
});

// #server-logg: what the bot did, for moderators. Unset → off.
const eventLog = createEventLog({
  send: LOG_CHANNEL_ID
    ? async (content) => {
        const channel = await client.channels.fetch(LOG_CHANNEL_ID);
        await channel.send({ content, allowedMentions: { parse: [] } });
      }
    : null,
});
// Prometheus metrics for the Grafana dashboard (wsj27-infra). Counts only —
// see src/metrics.js on what may become a label. Off unless METRICS_PORT is set.
const metrics = new Registry();
const m = {
  started: metrics.gauge("process_start_time_seconds", "When the process started, unix seconds"),
  ready: metrics.gauge("wsj27_discord_gateway_ready", "1 while the gateway session is ready"),
  ping: metrics.gauge("wsj27_discord_gateway_ping_seconds", "Gateway heartbeat round trip"),
  guildMembers: metrics.gauge("wsj27_discord_guild_members", "Members of the server (Discord's approximate count)"),
  guildOnline: metrics.gauge("wsj27_discord_guild_members_online", "Members online (Discord's approximate count)"),
  messages: metrics.counter("wsj27_discord_messages_total", "Messages written by people, per area", ["area"]),
  troopMessages: metrics.counter(
    "wsj27_discord_troop_messages_total",
    "Messages written by people in a troop's own channels",
    ["troop"],
  ),
  threadsCreated: metrics.counter("wsj27_discord_threads_created_total", "Threads and forum posts created, per area", [
    "area",
    "kind",
  ]),
  active: metrics.gauge(
    "wsj27_discord_active_members",
    "Unique members who wrote within the window, per area (in memory: low for a week after a restart)",
    ["area", "window"],
  ),
  troopActive: metrics.gauge(
    "wsj27_discord_troop_active_members",
    "Unique members who wrote in a troop's own channels within the window",
    ["troop", "window"],
  ),
  commands: metrics.counter("wsj27_discord_commands_total", "Slash commands handled", ["command", "outcome"]),
  notices: metrics.counter("wsj27_discord_watch_notices_total", "/bevaka DM notices delivered"),
  reopened: metrics.counter("wsj27_discord_threads_reopened_total", "Patrol threads reopened", ["trigger"]),
  reopenFailed: metrics.counter(
    "wsj27_discord_thread_reopen_failures_total",
    "Patrol threads that could not be reopened",
    ["trigger"],
  ),
  mutesActive: metrics.gauge("wsj27_discord_mutes_active", "Active /tysta mutes"),
  watchesActive: metrics.gauge("wsj27_discord_watches_active", "Leaders watching a troop with /bevaka"),
  rateLimited: metrics.counter("wsj27_discord_rate_limited_total", "Discord REST requests that hit a rate limit", [
    "global",
  ]),
};
m.started.set({}, Math.floor(Date.now() / 1000) - Math.floor(process.uptime()));
// Every series that is known up front starts at zero. A counter that has never
// been incremented has no series at all, and the dashboard shows "No data" for
// a quiet hour instead of 0. Commands are added below, after the handlers.
for (const area of AREA_LABELS) {
  m.messages.inc({ area }, 0);
  for (const kind of ["thread", "forum_post"]) m.threadsCreated.inc({ area, kind }, 0);
}
m.notices.inc({}, 0);
for (const trigger of ["event", "startup"]) {
  m.reopened.inc({ trigger }, 0);
  m.reopenFailed.inc({ trigger }, 0);
}
for (const global of ["true", "false"]) m.rateLimited.inc({ global }, 0);
const activity = new ActivityTracker();
const troops = new TroopLookup();
/** Troop numbers found at startup, so every troop reports 0 rather than nothing. */
let knownTroops = [];

const mutes = new MuteRegistry(client, eventLog.log);
const watches = new WatchRegistry(client, eventLog.log, { onNotice: () => m.notices.inc() });

metrics.collect(() => {
  m.ready.set({}, client.isReady() ? 1 : 0);
  // -1 until the first heartbeat has come back; no value beats a wrong one.
  if (client.ws.ping >= 0) m.ping.set({}, client.ws.ping / 1000);
  m.mutesActive.set({}, mutes.active.size);
  let watching = 0;
  for (const guild of client.guilds.cache.values()) watching += watches.count(guild);
  m.watchesActive.set({}, watching);

  const { areaRows, troopRows } = activityRows(activity, knownTroops);
  m.active.replace(areaRows);
  m.troopActive.replace(troopRows);
});

client.rest.on("rateLimited", (info) => m.rateLimited.inc({ global: String(Boolean(info.global)) }));

/** Member counts are not in the gateway cache without the Guild Members intent; ask the API. */
async function refreshGuildCounts() {
  let members = 0;
  let online = 0;
  for (const guild of client.guilds.cache.values()) {
    const fresh = await client.guilds.fetch({ guild: guild.id, withCounts: true, force: true });
    members += fresh.approximateMemberCount ?? 0;
    online += fresh.approximatePresenceCount ?? 0;
  }
  m.guildMembers.set({}, members);
  m.guildOnline.set({}, online);
}

if (METRICS_PORT) serveMetrics(metrics, Number(METRICS_PORT));

client.once("clientReady", async () => {
  console.log(`✅ ${client.user.tag} is online and ready!`);
  // The user id is what wsj27-infra's `type = "user"` overwrites must point at.
  console.log(`📊 Serving ${client.guilds.cache.size} guilds as user ${client.user.id}`);

  client.user.setActivity("Hjälpande bot", {
    type: ActivityType.Watching,
  });

  for (const guild of client.guilds.cache.values()) {
    try {
      knownTroops = [...new Set([...knownTroops, ...troopChannels(guild).keys()])];
      for (const troop of knownTroops) m.troopMessages.inc({ troop }, 0);
    } catch (error) {
      console.error(`Kunde inte läsa avdelningskanalerna i ${guild.id}:`, error);
    }
    const summary = [];
    try {
      const { kept, lifted } = await mutes.reconcile(guild);
      summary.push(`${kept} tystnader kvar, ${lifted} hävda`);
    } catch (error) {
      console.error(`Kunde inte läsa tillbaka tystnader i ${guild.id}:`, error);
      summary.push("⚠️ kunde inte läsa tillbaka tystnaderna");
    }
    try {
      const { reopened, failed } = await sweep(guild, eventLog.log);
      m.reopened.inc({ trigger: "startup" }, reopened);
      m.reopenFailed.inc({ trigger: "startup" }, failed);
      console.log(`🧵 Öppnade ${reopened} arkiverade patrulltrådar i ${guild.id}, ${failed} misslyckades`);
      summary.push(`${reopened} patrulltrådar öppnade igen`);
      if (failed > 0) summary.push(`⚠️ ${failed} patrulltrådar gick inte att öppna`);
    } catch (error) {
      console.error(`Kunde inte gå igenom patrulltrådar i ${guild.id}:`, error);
      summary.push(`⚠️ kunde inte gå igenom patrulltrådarna (${error.code ?? error.message})`);
    }
    // Nothing to restore: a watch lives in the chat's overwrites. Counted so
    // the startup line says how many leaders the bot is sending DMs to.
    summary.push(`${watches.count(guild)} bevakningar`);
    eventLog.log(`🟢 WSJ27-boten startade: ${summary.join(", ")}`);
  }

  const countGuild = () =>
    refreshGuildCounts().catch((error) => console.error("Kunde inte läsa medlemsantalet:", error));
  countGuild();
  setInterval(countGuild, 5 * 60 * 1000).unref();
});

// Discord archives a thread after a week without messages; patrol threads
// are kept open. See src/threads.js.
client.on("threadUpdate", async (_before, thread) => {
  const chats = troopChatIds(thread.guild);
  if (!shouldReopen(thread, chats)) return;
  const troop = chats.get(thread.parentId);
  try {
    await reopen(thread);
    m.reopened.inc({ trigger: "event" });
    eventLog.log(`🧵 avd ${troop}: patrulltråden <#${thread.id}> arkiverades av Discord och öppnades igen`);
  } catch (error) {
    console.error(`Kunde inte öppna patrulltråd ${thread.id}:`, error);
    m.reopenFailed.inc({ trigger: "event" });
    eventLog.log(
      `⚠️ avd ${troop}: kunde inte öppna patrulltråden <#${thread.id}> igen (${error.code ?? error.message})`,
    );
  }
});

// A leader who runs /bevaka gets a DM when the troop writes. See src/watches.js.
client.on("messageCreate", (message) => {
  try {
    watches.handleMessage(message);
  } catch (error) {
    console.error(`Kunde inte hantera meddelande ${message.id} för bevakning:`, error);
  }
  try {
    countMessage(message);
  } catch (error) {
    console.error(`Kunde inte räkna meddelande ${message.id}:`, error);
  }
});

/** Engagement counts: where people write, never what or who. See src/engagement.js. */
function countMessage(message) {
  if (!countsAsActivity(message)) return;
  const area = channelArea(message.channel);
  m.messages.inc({ area });
  const groups = [`area:${ALL}`, `area:${area}`];
  const troop = troops.troopOf(message.guild, message.channel);
  if (troop) {
    m.troopMessages.inc({ troop });
    groups.push(`troop:${troop}`);
  }
  activity.record(message.author.id, groups);
}

client.on("threadCreate", (thread, newlyCreated) => {
  if (!newlyCreated) return;
  const kind = thread.parent?.type === ChannelType.GuildForum ? "forum_post" : "thread";
  m.threadsCreated.inc({ area: channelArea(thread), kind });
});

const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

async function handlePing(interaction) {
  const uptime = Math.floor(process.uptime());
  const hours = Math.floor(uptime / 3600);
  const minutes = Math.floor((uptime % 3600) / 60);
  const seconds = uptime % 60;
  const since = hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m ${seconds}s`;

  await interaction.reply(
    ephemeral(`Jag lever. Uppe i ${since}, ansluten till ${client.guilds.cache.size} server(rar).`),
  );
}

/** Shared gate for /tysta and /häv-tystnad: who, whom, in which troops. */
function resolveTarget(interaction) {
  const target = interaction.options.getMember("deltagare");
  if (!target) return { ok: false, reason: "Den personen finns inte i servern." };

  const decision = authorize({
    invokerRoles: roleNames(interaction.member),
    invokerIsAdmin: interaction.memberPermissions.has("Administrator"),
    targetRoles: roleNames(target),
    targetIsBot: target.user.bot,
    isSelf: target.id === interaction.user.id,
  });
  return decision.ok ? { ...decision, target } : decision;
}

async function handleTysta(interaction) {
  const decision = resolveTarget(interaction);
  if (!decision.ok) return interaction.reply(ephemeral(decision.reason));

  const choice = interaction.options.getString("tid", true);
  const ms = durationMs(choice);
  if (!ms) return interaction.reply(ephemeral("Okänd tid."));
  const reason = interaction.options.getString("anledning") ?? undefined;
  const until = new Date(Date.now() + ms);

  // Several API calls follow; past three seconds Discord drops the interaction.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const done = [];
  for (const troop of decision.troops) {
    await mutes.mute(interaction.guild, {
      troop,
      userId: decision.target.id,
      until,
      byId: interaction.user.id,
      reason,
    });
    done.push(troop);
  }
  await interaction.editReply(
    `🔇 ${decision.target} är tystad i avdelning ${done.join(", ")} i ${formatRemaining(until)} (till <t:${Math.floor(
      until.getTime() / 1000,
    )}:f>). Det står i chatten, och hävs automatiskt.`,
  );
}

async function handleHav(interaction) {
  const decision = resolveTarget(interaction);
  if (!decision.ok) return interaction.reply(ephemeral(decision.reason));

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let lifted = 0;
  const cause = `hävd av ${await who(interaction.guild, interaction.user.id)}`;
  for (const troop of decision.troops) {
    if (await mutes.lift(interaction.guild, { troop, userId: decision.target.id, cause })) lifted += 1;
  }
  await interaction.editReply(
    lifted ? `🔈 ${decision.target} kan skriva igen.` : `${decision.target} var inte tystad.`,
  );
}

async function handleTystade(interaction) {
  const troops = leaderTroops(interaction.member, interaction.guild);
  if (troops.length === 0) {
    return interaction.reply(ephemeral("Kommandot kan bara avdelningens ledare använda."));
  }
  const active = mutes.list(troops);
  if (active.length === 0) {
    return interaction.reply(ephemeral(`Ingen är tystad i avdelning ${troops.join(", ")} just nu.`));
  }
  const lines = active.map(
    (m) =>
      `• <@${m.userId}> (avd ${m.troop}) — ${formatRemaining(m.until)} kvar, till <t:${Math.floor(m.until.getTime() / 1000)}:f>`,
  );
  await interaction.reply(ephemeral(lines.join("\n")));
}

async function handleBevaka(interaction) {
  const troops = watchableTroops(roleNames(interaction.member));
  if (troops.length === 0) {
    return interaction.reply(ephemeral("Kommandot kan bara avdelningens ledare använda."));
  }

  // An overwrite and a DM per troop; past three seconds Discord drops the interaction.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const lines = [];
  for (const troop of troops) {
    const outcome = await watches.watch(interaction.guild, { troop, user: interaction.user });
    lines.push(watchReply(outcome, troop));
  }
  await interaction.editReply(lines.join("\n"));
}

async function handleSlutaBevaka(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const troops = await watches.unwatchAll(interaction.guild, interaction.user.id, "avslutad med /sluta-bevaka");
  await interaction.editReply(
    troops.length ? `🔕 Du bevakar inte längre avdelning ${troops.join(", ")}.` : "Du bevakade ingen avdelning.",
  );
}

const handlers = {
  ping: handlePing,
  tysta: handleTysta,
  "häv-tystnad": handleHav,
  tystade: handleTystade,
  bevaka: handleBevaka,
  "sluta-bevaka": handleSlutaBevaka,
};
for (const command of Object.keys(handlers)) {
  for (const outcome of ["ok", "error"]) m.commands.inc({ command, outcome }, 0);
}

client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const handler = handlers[interaction.commandName];
  if (!handler) return;

  try {
    await handler(interaction);
    m.commands.inc({ command: interaction.commandName, outcome: "ok" });
  } catch (error) {
    m.commands.inc({ command: interaction.commandName, outcome: "error" });
    console.error(`/${interaction.commandName} failed:`, error);
    let text = "Något gick fel. Försök igen, eller säg till CMT.";
    if (error instanceof ForeignOverwriteError) {
      text = `${error.channel} har redan en egen behörighetsregel för den deltagaren, satt för hand. Jag rör den inte — be en Moderator.`;
    } else if (error?.code === 50013 || error?.code === 50001) {
      text = "Boten saknar behörighet i avdelningens kanaler — be CMT kontrollera overwrites för boten.";
    }
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(text).catch(() => {});
    } else {
      await interaction.reply(ephemeral(text)).catch(() => {});
    }
  }
});

client.on("error", (error) => {
  console.error("Discord client error:", error);
});

process.on("unhandledRejection", (error) => {
  console.error("Unhandled promise rejection:", error);
});

process.on("SIGINT", async () => {
  console.log("Received SIGINT, shutting down gracefully...");
  // Before destroy(): the buffered log lines need the gateway session's REST client.
  await eventLog.flush();
  client.destroy();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("Received SIGTERM, shutting down gracefully...");
  // Before destroy(): the buffered log lines need the gateway session's REST client.
  await eventLog.flush();
  client.destroy();
  process.exit(0);
});

client.login(DISCORD_TOKEN);
