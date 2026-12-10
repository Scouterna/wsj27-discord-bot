# 006. Lift a mute whose notice is gone

Status: Accepted · 2026-10-23

## Context

A mute's end time lives in its notice in the troop chat
([ADR 003](003-keep-the-state-in-discord.md)). After a restart the bot reads
the last 100 messages of each chat to find them. A notice can be deleted or
scroll out of reach, and then the bot has an overwrite and no end time. The
people muted are mostly 14-year-olds.

## Decision

We lift a mute whose notice cannot be found. The notice is read as data, not
trusted: the parser is anchored to the fixed text, so the member-written reason
cannot reach the timestamp, and an end time further out than the longest
offered mute is clamped to it.

## Consequences

- A lost notice ends a mute early; it never makes one permanent.
- A deleted notice lifts its mute at the bot's next restart, counted among the
  lifted mutes in the startup line, not at once.

## Alternatives considered

- Keep the overwrite until a human lifts it – a mute nobody remembers becomes a
  silence nobody chose.
