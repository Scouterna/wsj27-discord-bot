# 007. Tell a leader by DM, and never what was written

Status: Accepted · 2026-12-02

## Context

Past 2 500 members Discord stops sending mobile push for a channel set to "All
messages"; only mentions still push. The server had 2 575 members on
2026-12-02, when a leader reported it, and no server setting lifts the cap, so
a leader no longer hears their troop write. A DM always pushes.

## Decision

We send a leader who asks for it a DM when their troop writes, saying who
wrote, where, and a link – never the text. The bot runs without the Message
Content intent, so it never receives the text at all. At most one DM per
leader and troop goes out per five-minute window, the rest counted into it,
and none for what Discord already pushes.

## Consequences

- A leader hears a quiet troop at once and a busy one at most twelve times an
  hour.
- A leader who closes DMs from server members cannot use it; turning it on
  sends a test DM, so that shows at once.
- Nothing a participant writes passes through the bot.
