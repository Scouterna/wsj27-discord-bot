# Discord WSJ27 Bot

A Discord bot for WSJ 2027 Sverige. It lets a troop's leaders mute a
participant in the troop's own channels for a while (`/tysta`), sends a leader
a DM when their troop writes (`/bevaka`), keeps the patrols' private threads
from being archived, and confirms it is running (`/ping`).

The bot was written to let troops claim unique names from a fixed list —
`/take`, `/return`, `/list`, backed by a `claims.json` on an Azure Files share.
That feature was removed on 2026-08-17 because it is not going to be used. It
had also never worked: troop detection matched roles against
`/^Avd (\d{1,2}) .*$/`, and the WSJ27 guild has no such role — its troop roles
are `Deltagare-01` and `Ledare-01`, created by Terraform in
[Scouterna/wsj27-infra](https://github.com/Scouterna/wsj27-infra)
(`discord/roles.tf`). Checked against all 218 roles at the time, which also
included a per-troop `Avdelningssupport-Avd-01` (removed 2026-10-13): zero
matches. The bot was
in no guild at all until 2026-08-16, so the commands had never been reachable to
fail. `git log` has the code if any of it is wanted back.

## Commands

| Command | Who | Description |
| --- | --- | --- |
| `/ping` | anyone who can use slash commands | Replies, ephemerally, with uptime and guild count |
| `/tysta deltagare tid [anledning]` | `Ledare-NN`, administrators | Mutes a participant in troop NN's channels for 10 min – 1 week |
| `/häv-tystnad deltagare` | same | Lifts a mute early |
| `/tystade` | same | Lists the active mutes in the caller's troops |
| `/bevaka` | `Ledare-NN` | Sends the caller a DM when something is written in troop NN's channels |
| `/sluta-bevaka` | anyone who is watching | Turns the DMs off again |

### How `/tysta` works

Discord's own timeout ("Timeout Members") is guild-wide and cannot be scoped to
a channel, so a leader holding it could silence any participant everywhere. The
bot instead does what a leader with Manage Permissions would do by hand: it
writes a **member overwrite** for the participant in each of the troop's
participant channels that denies Send Messages, Send Messages in Threads, Add
Reactions, Create Public Threads and Create Private Threads, and deletes the
overwrite when the time is up. Reading is untouched.

- **Which channels are "the troop's"** is read off the guild: every text or
  forum channel whose overwrites let in exactly one `Deltagare-NN` role (View
  Channel allowed) belongs to troop NN (`troopChannels` in `src/mutes.js`). On
  the WSJ27 server that is `#NN-djur-chat` and `#NN-djur-ledarinfo`. A channel
  added to the troop in wsj27-infra is covered without a change here; a channel
  shared by several troops is nobody's to mute in and is skipped.
- **Who may mute whom** (`authorize` in `src/tysta.js`): the target must hold
  `Deltagare-NN` and nothing staff-like; the caller must hold `Ledare-NN` for
  that NN, or Administrator. Leaders and CMT can never be muted by this. Role *names* are the contract — wsj27-infra
  `discord/roles.tf` owns them, and a rename there breaks this silently.
- **The notice is the state.** The bot posts
  `🔇 @X är tystad i avdelningens kanaler till <t:EPOCH:f> (av @Y). Anledning: …`
  in the troop chat, and `🔈 @X kan skriva igen.` when it lifts. After a restart
  it reads the last 100 messages of each chat that has member overwrites, takes
  the newest notice per muted user, and either reschedules or lifts. A mute
  whose notice is gone (deleted, or scrolled past 100 messages) is lifted —
  failing open is the right failure for 14-year-olds. Keep `muteMessage` and
  `parseMuteMessage` in step.
- **Only its own overwrites.** A mute is recognised by shape: a member
  overwrite that allows nothing and denies exactly the five bits above
  (`isMute`). A member overwrite of any other shape — one a moderator wrote by
  hand — is never lifted or reconciled, only logged. The notice is read back as
  data, not trusted: the parser is anchored to the fixed text so the reason
  cannot reach the timestamp, and an expiry further out than the longest
  offered mute after the notice was posted is clamped to that.
- **Visibility.** The commands carry no `default_member_permissions`; the
  bot's own check is the gate. Participants cannot use slash commands at all on
  the WSJ27 server (`@everyone` is 0; `Avdelningsledare` and `CMT` carry
  USE_APPLICATION_COMMANDS), so they do not even see `/tysta`.

### How `/bevaka` works

Past 2 500 members Discord stops sending **mobile push** for a channel set to
"All messages"; only mentions still push
([server caps](https://support.discord.com/hc/en-us/articles/33694251638295-Discord-Account-Caps-Server-Caps-and-More)).
The WSJ27 server sits right at that line — 2 575 members on 2026-12-02, when a
leader reported it — and nothing in the server's settings can lift it. A DM
always pushes, so a leader who wants to hear the troop asks the bot for one.

- **What is watched** is the troop's channels, found the same way as for
  `/tysta` (`troopChannels`): `#NN-djur-chat` with its threads, the patrols'
  private ones included, and the posts in `#NN-djur-ledarinfo`. Those are the
  only channels the bot can see, so there is nothing else it could watch.
- **What a DM says** is who wrote, where, and a link — never what. The bot runs
  with the Guild Messages intent and *without* Message Content, so Discord does
  not send it the text at all.
- **At most one DM per window** (`WATCH_WINDOW_MS`, five minutes) per leader
  and troop. The first message goes out at once; what follows is counted and
  sent as one line when the window closes (`Throttle` in `src/bevaka.js`). A
  quiet chat notifies immediately, a busy one twelve times an hour at most.
- **Not sent** for the leader's own messages, for bots and system lines, and
  for messages Discord already pushes: `@everyone`/`@here`, a mention of the
  leader, or of `Ledare-NN`.
- **The overwrite is the state.** A watch is an *empty* member overwrite for
  the leader in the troop chat — allow 0, deny 0 (`isWatch` in `src/mutes.js`).
  It changes nobody's access, Discord keeps it (checked against the live
  server), and it needs no permission the bot did not already have: the same
  Manage Permissions overwrite that writes a mute writes this. A restart loses
  nothing but the open windows. Someone who deletes the entry in the channel's
  permission list has turned that leader's watch off.
- **Checked again before every DM.** The leader is fetched fresh and must still
  hold `Ledare-NN`; one who has left the troop or the server, or has closed
  their DMs, is unwatched and it is logged. A private thread is only mentioned
  to a leader who holds Manage Threads in the chat, which is what lets them
  open it.
- **Turning it on proves it works.** `/bevaka` writes the marker and then sends
  a confirmation DM. If Discord refuses the DM (`50007`: the leader does not
  accept DMs from server members) the marker is removed and the leader is told
  which setting to change.

## Patrol threads stay open

Patrols have no channels of their own — four per troop would break Discord's
500-channel and 250-role caps — so each patrol talks in a private thread in
`#NN-djur-chat`. Discord archives a thread after at most a week without
messages, and an archived thread drops out of the sidebar. `src/threads.js`
undoes that:

- On `threadUpdate`, an archived **private** thread whose parent is a troop
  chat is unarchived at once, and its own auto-archive window is raised to one
  week in the same edit. No message, no notification.
- On startup, every archived private thread in the troop chats is reopened
  (`fetchArchived({ type: "private", fetchAll: true })`, paged), for what was
  archived while the bot was offline.
- **A locked thread is left alone.** Locking is how a leader closes a patrol
  thread for good; plain archiving cannot be told from Discord's own timeout
  without the audit log. Public threads are never touched.

Troop chats are found the same way as for `/tysta` (`troopChannels`).

## What the bot did — #server-logg

Everything the bot does on its own or on a leader's behalf is written, one line
each, to a moderator-only channel (`LOG_CHANNEL_ID`; on the WSJ27 server
`#server-logg`, shared with the ScoutID bot). Unset, logging is off.

| Line | When |
| --- | --- |
| `🔇 avd NN: **Namn** tystad till … av **Ledare** — ”anledning”` | `/tysta` |
| `🔈 avd NN: **Namn** kan skriva igen — hävd av **Ledare**` / `tiden gick ut` / `… efter omstart` | `/häv-tystnad`, expiry, reconcile |
| `🧵 avd NN: patrulltråden #tråd arkiverades av Discord och öppnades igen` | a patrol thread reopened |
| `🔔 avd NN: **Ledare** bevakar avdelningens kanaler` | `/bevaka` |
| `🔕 avd NN: **Ledare** bevakar inte längre — avslutad med /sluta-bevaka` / `är inte längre ledare i avdelningen` / `har lämnat servern` / `tar inte emot DM från boten` | `/sluta-bevaka`, or the check before a DM |
| `🟢 WSJ27-boten startade: N tystnader kvar, M hävda, K patrulltrådar öppnade igen, B bevakningar` | startup, with a `⚠️` part if a step failed |

The DMs themselves are not logged — only that a watch began or ended.

Lines are buffered and sent every three seconds, batched under Discord's
2000-character limit, and flushed on SIGTERM. A failed write is logged to
stdout and dropped — it never fails the command that caused it
(`src/eventlog.js`). People are written as `**display name**`, not as
mentions, and the message is sent with all mentions suppressed.

### Permissions the bot needs

The bot has no role on the WSJ27 server (invited with `permissions=0`). What it
needs is a `type = "user"` overwrite on its user id in each troop channel,
managed in wsj27-infra `discord/permissions.tf` (`troop_chat_wsj27_bot`,
`troop_forum_wsj27_bot`):

| Channel | Allow |
| --- | --- |
| `#NN-djur-chat` | View Channel, Read Message History, Send Messages, Manage Permissions, Manage Threads |
| `#NN-djur-ledarinfo` | View Channel, Manage Permissions |
| `#server-logg` | View Channel, Send Messages |
| IST, leader and CMT channels, and every `#NN-djur-internt-ledare` (`wsj27_bot_view`) | View Channel — for the engagement metrics only |

Manage Permissions *as a channel overwrite* is what lets the bot deny bits it
does not hold itself — Discord otherwise only allows a bot to allow/deny
permissions it has. Nothing guild-wide is required: no audit log, no Moderate
Members, no view of other channels. The bot logs the user id it runs as on
startup (`Serving N guilds as user …`); that is the id the overwrites must
target. A `50013 Missing Permissions` on `/tysta` means an overwrite is missing
or the id is wrong, not that the token is.

Manage Threads in the chat is for the patrol threads: without it the bot
neither sees private threads it is not a member of, nor gets their
`threadUpdate`, nor may list them archived. Missing, the startup log shows a
`50001`/`50013` from the thread sweep, and threads quietly stay archived.

`/bevaka` needs nothing added to this table. View Channel is what makes
Discord send the bot a channel's message events, and Manage Permissions writes
the marker. What it does need is the **Guild Messages** gateway intent, which
is not a privileged one: nothing to switch on in the Developer Portal.

## Metrics — `/metrics` for Grafana

With `METRICS_PORT` set, the bot serves Prometheus metrics on that port at
`GET /metrics` (`src/metrics.js`, written by hand: counters and gauges are all it
needs, and a dependency would be one more thing to patch). wsj27-infra sets
`METRICS_PORT=9464`, scrapes it with a ServiceMonitor and draws it in the
"WSJ27 Discord-botar" Grafana dashboard. It is a port of its own, not routed by
any Ingress; unset, no port is opened.

| Metric | What |
| --- | --- |
| `wsj27_discord_gateway_ready`, `wsj27_discord_gateway_ping_seconds` | Is the gateway session up, and the heartbeat round trip |
| `wsj27_discord_guild_members`, `…_guild_members_online` | Discord's approximate member and online counts, fetched every 5 min — without the privileged Guild Members intent the gateway cache cannot count members |
| `wsj27_discord_messages_total{area}` | Messages written by people, per area |
| `wsj27_discord_troop_messages_total{troop}` | The same, in a troop's own channels (`troopChannels`, as for `/tysta`) |
| `wsj27_discord_active_members{area,window}` | Unique members who wrote within `1d` / `7d`; `area="alla"` is everyone |
| `wsj27_discord_troop_active_members{troop,window}` | The same, per troop |
| `wsj27_discord_threads_created_total{area,kind}` | New threads and forum posts |
| `wsj27_discord_commands_total{command,outcome}` | Slash commands handled, `ok` or `error` |
| `wsj27_discord_watch_notices_total`, `…_watches_active`, `…_mutes_active` | What `/bevaka` and `/tysta` are doing |
| `wsj27_discord_threads_reopened_total{trigger}`, `…_thread_reopen_failures_total{trigger}` | Patrol threads kept open, `event` or `startup` |
| `wsj27_discord_rate_limited_total{global}` | REST requests that hit a Discord rate limit |

**Counts only, never people.** The cluster's Grafana is readable by all of
Scouterna whatever the namespace, so no label may carry a user id, a name or
message text. The labels are areas, troop numbers, command names and outcomes.

**The area is read off the channel's category name** (`areaOf` in
`src/engagement.js`): `Avdelning…` → `avdelningar`, `IST…` → `ist`, `Ledar…` →
`ledare`, `CMT`, `Välkommen` → `valkommen`, anything else `ovrigt`. The
categories are named in wsj27-infra `discord/channels_*.tf`; rename one there
without updating `AREAS` and its messages move to `ovrigt`. A thread or forum
post counts towards its parent channel. Bots, webhooks and system messages are
not counted.

**Every known series starts at zero**: each area, each troop found at startup,
each command and outcome. A counter that has never been incremented has no
series at all, and Grafana shows a quiet hour as "No data" instead of 0.

**The bot only counts what it can see.** Discord sends a message event only for
channels the bot may view, and the bot has no role: it sees the channels where
wsj27-infra gives it an overwrite: the troop channels, `#server-logg`, and View
Channel alone in the IST, leader and CMT channels and the troops' internal leader
channels (`wsj27_bot_view` in
`discord/permissions.tf`). A channel outside those lists reads as nothing.

**Active members are counted in memory.** The bot keeps who wrote when for at
most seven days, to count unique writers, and exports only the count. A restart
starts the windows from zero, so for a week after one the `7d` figure is too
low. Storing ids to avoid that would contradict *Storage — none* below.

## Project structure

```text
src/
├── index.js              Gateway client, activity, command handlers
├── deploy-commands.js    Slash command registration
├── tysta.js              Pure logic: role parsing, authorization, durations, notice format
├── mutes.js              Discord side: find troop channels, write/remove overwrites, reconcile
├── bevaka.js             Pure logic: who may watch, the DM texts, the throttle
├── watches.js            Discord side: the watch marker, messages in, DMs out
├── threads.js            Keep patrol threads (private threads in troop chats) unarchived
├── eventlog.js           Buffered lines to #server-logg (LOG_CHANNEL_ID)
├── metrics.js            Prometheus text format and the /metrics server (METRICS_PORT)
├── engagement.js         Pure logic: message area, troop lookup, unique active members
└── commands/
    └── index.js          Slash command definitions
test/                     node --test; `npm test`
```

## Setup

### 1. Configure environment

```bash
cp .env.example .env
# Fill in DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID; LOG_CHANNEL_ID and METRICS_PORT are optional
```

### 2. Deploy slash commands (once)

```bash
npm run deploy
```

### 3. Run locally

```bash
npm install
npm start
```

Or with Docker:

```bash
docker-compose up -d
```

## Deployment

This repository builds the image and nothing else.
[publish.yml](.github/workflows/publish.yml) runs on every push to `main` and
pushes `ghcr.io/scouterna/wsj27-discord-bot:<sha7>` — the short commit SHA,
never `latest`. There are no Kubernetes manifests here any more.

[tests.yml](.github/workflows/tests.yml) runs `npm run check:lint` (ESLint),
`check:format` (Prettier), `check:markdown` (markdownlint) and `npm test` on
every pull request and every push to another branch, each as its own step so one
run reports every failure, and `publish.yml` runs it first: a commit that fails
them never becomes an image. Fix formatting with `npm run format`; Prettier
leaves Markdown alone on purpose (`.prettierignore`), and markdownlint checks
its structure without its line length. The workflow also lints itself with
actionlint, and fails if `package-lock.json` resolves from anything but the
public npm registry, since the image build depends on that.

`npm install` points git at [.githooks/](.githooks): `commit-msg` holds the
message to [commitlint.config.js](commitlint.config.js) (Conventional Commits,
scope allowed), and `pre-push` runs the same checks and tests as CI, stopping at
the first failure.

Dependencies are pinned to exact versions. Dependabot proposes updates weekly,
once a release is 14 days old ([dependabot.yml](.github/dependabot.yml) says
why); add a new one with `npm install -E`.

The bot is deployed from [Scouterna/wsj27-infra](https://github.com/Scouterna/wsj27-infra):
[`k8s/prod/discord-wsj27-bot.yaml`](https://github.com/Scouterna/wsj27-infra/blob/main/k8s/prod/discord-wsj27-bot.yaml),
applied by ArgoCD to namespace `proj-wsj27-prod` on Scouterna's
`webservices-v2` cluster. **To release, set the image tag there to the new
`<sha7>` and commit**; to roll back, set the previous one. The secret
`discord-wsj27-bot-secrets` (`DISCORD_TOKEN`, `DISCORD_CLIENT_ID`,
`DISCORD_GUILD_ID`) is a SealedSecret beside it. How to rotate it, and how to
look at the running pod with the team's read-only access, is in that repo's
[`k8s/discord-bots.md`](https://github.com/Scouterna/wsj27-infra/blob/main/k8s/discord-bots.md).

It runs **exactly one replica**: this is a gateway bot, and a second instance
opens its own gateway session and answers every command twice. There is no
Service and no Ingress: nothing talks to this bot over HTTP.

### Deploy slash commands

```bash
docker run --rm --env-file .env ghcr.io/scouterna/wsj27-discord-bot:<sha> node src/deploy-commands.js
```

Guild command registration fails with `50001 Missing Access` until the bot is
actually a member of the guild.

## Storage — none

The bot holds no state of its own, mounts no volume and reads no files beyond
its own source. The one thing it needs to remember — when each mute ends — it
writes into Discord itself, as the notice in the troop chat (see *How `/tysta`
works*), and reads back on startup. Restarting it loses nothing but the
in-memory activity counts behind the metrics (see *Metrics*), and a mute
survives a restart as long as its notice does. Who is watching a troop
(`/bevaka`) is in Discord too, as an empty member overwrite in the troop chat.

It used to mount an Azure Files share at `/persistent` for `claims.json`. The
share, its storage account `stdiscordwsj27botprodsec`, the resource group around
them and the `wsj27-bot-storage` Secret were all deleted on 2026-08-17 together
with the feature that used them. The share had never held a byte — the bot never
successfully served a request. **This repository has no Azure dependency of any
kind now**: it builds to GHCR, and runs wherever wsj27-infra deploys it.

## Troubleshooting

- **Bot doesn't respond**: Check if commands are deployed (`npm run deploy`), verify bot permissions
- **A leader does not see `/tysta`**: they lack USE_APPLICATION_COMMANDS in that
  channel. On the WSJ27 server it sits on the `Avdelningsledare` marker, which
  the ScoutID bot grants on linking — an unlinked leader has no commands.
- **`/tysta` answers "Boten saknar behörighet"**: the bot's overwrite in that
  troop's channel is missing or points at the wrong id. Compare the id in the
  startup log with `local.wsj27_bot_user_id` in wsj27-infra.
- **`/bevaka` answers that it cannot send a DM**: the leader has turned off
  direct messages from server members for this server (server name → Privacy
  Settings). Nothing was kept; they change the setting and run it again.
- **A leader who ran `/bevaka` gets no DMs**: look in `#server-logg` for a `🔕`
  line with the reason, then at the troop chat's permission list — the watch is
  the entry for that leader with nothing allowed or denied, and it is gone if
  someone tidied it away. No DM is sent for a message that mentions the leader,
  `Ledare-NN` or `@everyone`; Discord pushes those itself.
- **Bot appears healthy but does nothing**: check the guild count, not the pod.
  `kubectl -n proj-wsj27-prod logs -l app=discord-wsj27-bot` must show
  `Serving 1 guilds`. It read
  `0` from the AKS migration until 2026-08-16 while every pod-level signal
  stayed green. Inviting the bot needs Manage Server in the Discord UI and
  cannot be done from Terraform.
- **Commands not showing**: Run `npm run deploy`. Guild commands appear instantly; global commands take up to 1 hour
