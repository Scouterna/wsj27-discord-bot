# 010. Let no person reach the metrics

Status: Accepted · 2026-12-10

## Context

The cluster's Grafana is readable by the whole organization, whatever the
namespace. The bot sees user ids, names and message metadata, and a label is
the easiest place for one to leak into.

## Decision

We expose only counts and gauges, labeled by area or reason, never by a user
id, a name or a message, on `METRICS_PORT` – a port no Ingress routes. The
text format is written by hand rather than with a client library.

## Consequences

- The dashboard shows activity and health and nothing about a person.
- A question about one person is answered in Discord, not in Grafana.
- One less dependency to keep patched, and one small formatter to keep correct.
