# 005. Find a troop's channels by their overwrites

Status: Accepted · 2026-10-23

## Context

`/tysta`, `/bevaka` and the patrol-thread sweep all act on "the troop's
channels". The channels and roles are created by Terraform in wsj27-infra, and
their names and number per troop can change there without anyone thinking of
the bot.

## Decision

We read a troop's channels off the guild: every text or forum channel whose
overwrites let in exactly one `Deltagare-NN` role belongs to troop NN. A channel
shared by several troops belongs to none. The role names `Deltagare-NN` and
`Ledare-NN` are the contract with wsj27-infra.

## Consequences

- A channel added to a troop in wsj27-infra is covered without a change here.
- Renaming the troop roles in wsj27-infra breaks the bot silently.
