# 003. Keep the state in Discord

Status: Accepted · 2026-10-23

## Context

The bot needs to remember a little: when each mute ends, and which leader
watches which troop. Its first feature kept state in a file on an Azure Files
share, which was deleted with the feature on 2026-08-17. A store means a
backup, a migration, and a second copy of facts the guild already shows to the
people who moderate it.

## Decision

We keep every piece of state in the guild itself:

- **A mute** is a member overwrite of one exact shape, plus the notice the bot
  posts in the troop chat, which carries the end time and is read back on
  startup.
- **A watch** is an empty member overwrite for the leader in the troop chat.

The bot mounts no volume and holds nothing but what it can rebuild on start.

## Consequences

- A restart loses nothing but open notification windows and in-memory metric
  counts.
- A moderator sees and can undo every piece of state in Discord's own UI.
- State is only as durable as its marker: a deleted notice ends a mute
  ([ADR 006](006-lift-a-mute-whose-notice-is-gone.md)), and a deleted overwrite
  ends a watch.
