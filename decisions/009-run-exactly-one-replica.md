# 009. Run exactly one replica

Status: Accepted · recorded 2026-12-10

## Context

The bot is a gateway bot: each process opens its own gateway session and
receives every event. A second replica would answer every command twice, post
every notice twice and send every DM twice.

## Decision

We run one replica and accept the seconds of downtime a restart or a rollout
costs. The bot holds nothing a restart loses
([ADR 003](003-keep-the-state-in-discord.md)).

## Consequences

- A rollout replaces the pod rather than overlapping it – the Deployment uses
  `Recreate`, since a surge would briefly run two – so commands fail for the
  seconds in between.
- Scaling out would need sharding, not replicas.
