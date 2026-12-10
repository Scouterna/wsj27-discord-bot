# 008. Keep patrol threads open, and leave locked ones alone

Status: Accepted · 2026-11-20

## Context

Patrols talk in private threads in their troop chat, because a channel per
patrol would break Discord's channel and role caps. Discord archives a thread
after at most a week without messages, and an archived thread drops out of the
sidebar, so a patrol loses its place.

## Decision

We unarchive an archived private thread in a troop chat as soon as Discord
archives it, and raise its own archive window to a week, without a message. On
startup we reopen what was archived while the bot was offline. A locked thread
is left alone: locking is how a leader closes a patrol thread for good. Public
threads are never touched.

## Consequences

- Patrol threads stay in the sidebar for the whole event.
- A leader who wants a thread gone locks it; archiving alone does not stick.
- The bot needs Manage Threads in the troop chats.
