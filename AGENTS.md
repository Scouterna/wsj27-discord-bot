# AGENTS.md

How to work in this repository. [README.md](README.md) says what the bot does
and why it is built the way it is; this file is about how to change it. Read
both before you write.

## Project

A Discord gateway bot for the Swedish contingent to the World Scout Jamboree
2027: per-troop mutes (`/tysta`), DMs to a leader when their troop writes
(`/bevaka`), patrol threads kept open, a log of what it did in `#server-logg`,
and Prometheus metrics. One process, one gateway session, no storage – the
guild itself holds the state.

- **Runtime:** Node.js 24 LTS, ESM (`"type": "module"`), discord.js 14
- **Tests:** `node --test`, no network and no Discord
- **Formatting:** Prettier ([prettier.config.mjs](prettier.config.mjs)); it
  leaves Markdown alone, see [.prettierignore](.prettierignore)
- **Linting:** ESLint ([eslint.config.js](eslint.config.js)) and markdownlint
  ([.markdownlint-cli2.jsonc](.markdownlint-cli2.jsonc))
- **Commit messages:** commitlint ([commitlint.config.js](commitlint.config.js))

This repository builds an image and nothing else. Deployment, the bot's
Kubernetes manifest, its secrets, and the Discord server's roles and channels
live in [Scouterna/wsj27-infra](https://github.com/Scouterna/wsj27-infra).

## The map

| Question                                        | Where it is answered                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------- |
| What each command does, and why it works so     | README, [Commands](README.md#commands) and the "How … works" sections     |
| Which channels are a troop's, and who may act   | README, [How `/tysta` works](README.md#how-tysta-works)                   |
| What the bot writes to `#server-logg`           | README, [What the bot did](README.md#what-the-bot-did--server-logg)       |
| Which permissions the bot needs                 | README, [Permissions the bot needs](README.md#permissions-the-bot-needs)  |
| What the metrics are and what they never carry  | README, [Metrics](README.md#metrics--metrics-for-grafana)                 |
| Where a piece of code goes                      | README, [Project structure](README.md#project-structure)                  |
| How it is built, released and run               | README, [Deployment](README.md#deployment), then wsj27-infra              |
| How the role and channel names are made         | wsj27-infra, `discord/` (Terraform)                                       |
| Why it is built the way it is                   | [decisions/](decisions/README.md), one record per decision                |

Never change what an accepted decision record decided without a new record
that supersedes it ([ADR 001](decisions/001-record-design-decisions.md)). A
choice that is expensive to reverse, or that someone will propose again, gets a
record of its own.

Where the README and the code disagree, the code is what exists, and the
README is wrong until it is fixed in the same change.

## Contracts with the server

The bot reads the guild's shape rather than configuration, so a few names are a
contract with wsj27-infra, which owns them. A rename there breaks the bot
silently.

- Role names: `Deltagare-NN` and `Ledare-NN` per troop, plus the staff roles
  the README names.
- A troop's channels are found by their overwrites, not their names – every
  text or forum channel that lets in exactly one `Deltagare-NN`.
- State lives in Discord: a mute is a member overwrite of one exact shape plus
  the notice in the troop chat; a watch is an empty member overwrite. Never add
  a store for something the guild already holds.

Everything a user reads is Swedish. Everything else – code, comments, logs
meant for maintainers, this file, the README – is English.

## Working in the repository

`npm install` is the only setup step. It installs the dependencies and points
git at [.githooks/](.githooks).

**Before handing work back, run every check** – `npm run check:lint`,
`check:format`, `check:markdown`, and `npm test` – as separate commands, so one
pass reports every failure. `npm run format` repairs formatting; lint and
Markdown findings are fixed by hand. The same checks run in
[tests.yml](.github/workflows/tests.yml) as separate steps, `commit-msg` holds
the message to the rules below, and `pre-push` runs the checks again.

Dependencies are pinned to exact versions; add one with `npm install -E`, and
raise it before adding it – a dependency is a decision. Development happens
partly behind an internal registry mirror that serves a release only once it
is about 14 days old, which is why Dependabot waits that long. When `npm ci`
answers 404 for a tarball, that is the mirror lagging, not a network glitch:
stay on what it serves. After an install there, rewrite the mirror's host in
`package-lock.json` back to `registry.npmjs.org`, or CI fails on purpose.

Nothing here talks to the real Discord in a test. Running the bot against the
live guild, or registering commands with `npm run deploy`, is something you
ask for first.

## Comments

- A comment earns its place by saying something the code cannot – why a rule is
  switched off, why a value is what it is, what breaks without it.
- Write a comment that survives a rename or a refactor: the reason, the
  invariant or the constraint, not symbol names, counts or call sequences.
- A comment describes the code as it is now. History – what was tried, what was
  removed, the incident that motivated it – goes in the commit message.
- Where a fact is documented where it is implemented, do not repeat it on every
  caller.
- Write sentences, not labels. "Fails open, because a stuck mute is worse for
  a 14-year-old than a lifted one", not "fails open: safer".

## Language and writing

All text in the repository – documentation, comments, commit messages, pull
requests – is read by someone who has the code open. Write the least that says
what the code and the diff cannot.

Never write:

- A restatement of the task, the diff, or the files touched
- Summary, Overview, Conclusion, or Next steps sections
- A testing section saying the checks passed – CI shows that
- Filler and inflation – "robust", "comprehensive", "seamless", "ensures"
- Hedges on facts you checked, and offers of further help

American English, the Oxford comma, short sentences. Markdown: a blank line
before every list, ATX headings, one H1, fenced code blocks with a language.

## Git workflow

- Never commit unless explicitly asked. Never push or open a pull request
  unless explicitly asked.
- Never skip a hook with `--no-verify`. A failing hook is fixed, not bypassed.
- Never add AI attribution – no co-author trailers, no "generated by" lines.
- Branches are `<type>/<slug>`, for example `feat/bevaka`, cut from an
  up-to-date `main`.
- All changes reach `main` through a pull request, merged with a merge commit.

## Commit messages

[Conventional Commits](https://www.conventionalcommits.org/), enforced by
`commit-msg`: `<type>(<scope>): <description>`, the scope optional.

- Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`,
  `ci`, `chore`, `revert`. A breaking change is `!` after the type or scope.
- Subject: imperative, no trailing period, 72 characters at most.
- Body: most commits have one, because a change worth making has a reason the
  diff cannot show. One `-` bullet per decision, each a full sentence wrapped at
  about 72 characters with continuation lines indented two spaces, and a blank
  line between bullets. A bullet that only says what changed is the diff in
  prose – give it the reason or cut it.

```text
fix: report patrol threads the startup sweep could not reopen

- A thread the bot lacks Manage Threads in stays archived, and nothing
  said so; the sweep now names each one in #server-logg.
```

## Pull requests

The title is a sentence with no type prefix. The description opens with a
sentence or two saying what is true now, then only the parts the change has:

- **Worth a close read** – the decisions and the non-obvious parts, a bullet
  each. A dependency added or removed always gets one.
- **A closing paragraph** – what could break, and anything the verification
  took that CI does not run, such as a test against the live guild.

No inventory of files, no checklist, no testing section. A small change is a
title and a sentence. The description can be short because the commits are not.

## Where agent material lives

`CLAUDE.md` holds only `@AGENTS.md`, which Claude Code reads as an import, so
every harness reads the same rules. It is not a symlink, because a checkout
with `core.symlinks` off – any clone made on Windows – writes a symlink as a
file holding its target's name, and Claude Code then loads no rules at all.

Two agents live in [.claude/agents/](.claude/agents): `developer` builds a
change and hands it back uncommitted, and `reviewer` reviews it, walks the
human through staging it one file at a time, and drafts the commit message and
pull request description. The human commits.

Working scratch for one piece of work – requirements, a design, a plan – goes in
`.agents/specs/<branch>/`, where `<branch>` is the branch name with `/` replaced
by `-`. It is gitignored: the durable record is the code, the README and the
commit messages.
