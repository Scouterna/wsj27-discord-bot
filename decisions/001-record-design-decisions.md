# 001. Record design decisions

Status: Accepted · 2026-12-10

## Context

The reasons behind this bot's design – why a mute is an overwrite, why the
guild holds the state, why a watch is a DM – lived in the README beside how the
features work, and in commit messages. A superseded decision left no trace but
an edit.

## Decision

We record a choice as a numbered decision record in `decisions/` when it is
expensive to reverse, closes off an alternative someone will reasonably propose
again, or shapes more than one part of the code. A bug fix, a refactor, a
dependency bump or a choice local to one function does not earn one; its
commit message explains it.

An accepted record is never rewritten to say something else. A decision that
changes gets a new record, and the old one's status names its successor. A
record may be edited for clarity.

The README describes how the bot works now and links the record behind a
choice, rather than arguing it again.

## Consequences

- The reason for a design is findable in one place, and survives the README
  being rewritten.
- Writing a record is one more step for the changes that earn one.
