# 004. Mute with member overwrites in the troop's channels

Status: Accepted · 2026-10-23

## Context

Leaders need to quiet a participant in their own troop for a while. Discord's
timeout is guild-wide and cannot be scoped to a channel, so a leader holding
it could silence any participant everywhere – and leaders must never be able to
act outside their troop.

## Decision

We mute by writing a member overwrite in each of the troop's participant
channels that denies sending, reacting and creating threads, and nothing else,
and by deleting it when the time is up. The bot does it on the leader's behalf,
after checking that the caller holds `Ledare-NN` for the target's troop and
that the target holds `Deltagare-NN` and nothing staff-like.

## Consequences

- A mute reaches exactly one troop's channels, and reading is untouched.
- The bot needs Manage Permissions on those channels.
- An overwrite of any other shape – one a moderator wrote by hand – is never
  lifted or reconciled by the bot, only logged.

## Alternatives considered

- Discord's timeout – guild-wide, so the permission would reach every troop.
