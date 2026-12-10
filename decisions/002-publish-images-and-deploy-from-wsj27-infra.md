# 002. Publish images here, and deploy from wsj27-infra

Status: Accepted · 2026-10-08

## Context

The bot was first deployed from this repository – Container Apps Terraform, a
storage share, then Kubernetes manifests and a deploy job. The Discord server,
the cluster's namespace, the secrets and the sibling bot are all managed in
wsj27-infra, so the deployment had two homes and a deploy here needed cluster
credentials in CI.

## Decision

We build and push `ghcr.io/scouterna/wsj27-discord-bot:<sha7>` here and nothing
else. wsj27-infra pins the tag, holds the manifest and the sealed secrets, and
is where a release happens. No moving tag is published.

## Consequences

- No CI here holds cluster credentials.
- A release is a one-line commit in wsj27-infra, and a rollback the same.
- A change that needs a new env var or permission is two pull requests, one in
  each repository.
