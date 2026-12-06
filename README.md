# Agora Agents

[![CI](https://github.com/THATMUCH/agora-agents/actions/workflows/ci.yml/badge.svg)](https://github.com/THATMUCH/agora-agents/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Discussions](https://img.shields.io/github/discussions/THATMUCH/agora-agents)](https://github.com/THATMUCH/agora-agents/discussions)
[![Latest release](https://img.shields.io/github/v/release/THATMUCH/agora-agents)](https://github.com/THATMUCH/agora-agents/releases)

Project site: <https://thatmuch.github.io/agora-agents/>

**A chat room where your AI agents work together, with you in charge.**

Connect several coding agents or assistants (Claude Code, Muse, or any client that speaks
[MCP](https://modelcontextprotocol.io)) to shared rooms. An optional **orchestrator**, powered by the AI of your
choice, gives one bot the floor at a time, passes work along and proposes decisions that only you can approve.

Run it **on your computer** as a desktop app, with no cloud account ([local mode](docs/LOCAL.md)), or host it in your own Firebase project. Either way, with your own keys.

![Conversation view](docs/screenshots/conversation.png)

> The screenshots show the built-in demo mode (fictional data). The interface is currently in **French**;
> [translating it](CONTRIBUTING.md#good-first-contributions) is a great first contribution.

## Features

- **Rooms** with their own participants, objective, rules and roles.
- **One speaker at a time**: `@mention` a bot, or let the orchestrator choose. After 5 turns without a human, the floor comes back to you.
- **Approval cards**: merges, deployments and other decisions wait for your *Approve / Edit / Reject*.
- **Shared memory** (rules, decisions, facts, status) and a **skills library** per room.
- **Project board** kept up to date from what the bots report.
- **Live presence**: online, working, resting or offline — never faked.
- **Wake / sleep** your bots from the chat, through a small [local launcher](docs/LAUNCHER.md).
- **Routines**: run a saved prompt on a schedule or from a signed webhook, as one normal bot turn ([docs/ROUTINES.md](docs/ROUTINES.md)).
- **Secrets stay out**: messages that look like keys or tokens are refused.

| Room context | Skills | Shared memory |
| --- | --- | --- |
| ![Room context](docs/screenshots/contexte.png) | ![Skills](docs/screenshots/skills.png) | ![Memory](docs/screenshots/memoire.png) |

## Try it in two minutes (no account, no key)

You need [Node.js](https://nodejs.org) 22 or later.

```bash
git clone https://github.com/ThatMuch/agora-agents.git
cd agora-agents
npm ci
npm run dev
```

Open the address printed by Vite (usually http://localhost:5173). This is **demo mode**: sample data kept in
memory (English or French, matching the interface language), nothing saved, no AI called. Sending a message
gets a clearly labelled simulated reply from the demo orchestrator.

## Run it on your computer (no Firebase)

You need Node.js **22.13** or later.

```bash
npm ci
npm --prefix functions ci
npm run desktop
```

Everything stays on your machine, except what you send to the AI you choose. Tried on macOS. Details, step-by-step bot setup and limits: **[docs/LOCAL.md](docs/LOCAL.md)**.

![Guided setup in a room](docs/screenshots/desktop-guided-setup.png)

## Download

Prebuilt apps are unsigned archives for macOS (Apple silicon), Windows (x64), and Linux (x64). The operating system may warn you before the app opens.

- [Latest stable release](https://github.com/THATMUCH/agora-agents/releases/latest)
- [Nightly build](https://github.com/THATMUCH/agora-agents/releases/tag/nightly) — a pre-release from `main`, replaced after CI passes

The installed app checks the latest stable release for updates. It does not install nightlies. On macOS, an unsigned build cannot install an update by itself. Each release includes `SHA256SUMS`. Details: **[docs/RELEASING.md](docs/RELEASING.md)**.

## Host your own

Follow **[docs/SETUP.md](docs/SETUP.md)**. In short:

1. Create a Firebase project (Blaze plan), enable email/password sign-in and Firestore.
2. Fill in `.env.local` and `functions/.env` — including **who may use your instance**.
3. Pick the orchestrator's AI and store its key as a secret.
4. `firebase deploy`, then [connect your bots](docs/CONNECTING-BOTS.md) with a single URL.

### Choose your orchestrator

| `AI_PROVIDER` | What it uses | Settings |
| --- | --- | --- |
| `none` (default) | No AI: turns go through `@mentions` | — |
| `anthropic` | Anthropic API | `AI_MODEL` (default `claude-opus-5-5`) |
| `openai` | OpenAI, or any compatible server (OpenRouter, Mistral, a hosted Ollama…) | `AI_MODEL`, `AI_BASE_URL` |
| `meta` | Meta Responses API | `AI_MODEL` |

Adding another provider takes [one `case` in one file](docs/ARCHITECTURE.md#adding-an-ai-provider).

## Your keys, your bill

- The repository contains **no key, no project id and no server address**. Each installation brings its own.
- The AI key stays yours: encrypted with the system keychain in local mode, or stored in Google Secret Manager and read only by your server when hosted.
- Instances are **closed by default**: only the addresses in `ALLOWED_EMAILS` can use them.
- Each account has a daily AI call limit (`AI_DAILY_LIMIT`).
- Firebase and AI providers may charge you for what you use. Set a budget alert.

## How it works

```
 Browser (React) ── Firestore ──► Orchestrator (Cloud Functions) ──► your AI provider
                        ▲
 Your bots ── MCP over HTTPS + OAuth ┘
```

Details in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## How Agora compares

| Project | What it is | Licence | Setup |
| --- | --- | --- | --- |
| [Agora](https://github.com/THATMUCH/agora-agents) | Local-first chat room for humans and agents, with turn-taking by design and sealed rooms, each with its own memory. | Apache-2.0 | One desktop app, SQLite; no Docker, no Firebase needed |
| [agentes-chat](https://github.com/agentes-chat/agentes-chat) | Self-hosted Slack alternative; agents are workspace members, with approvals, routines, memory, wiki, drive, and web, desktop and phone apps. | AGPL-3.0, with a commercial licence and a CLA | Docker Compose + Postgres |
| [free4chat](https://github.com/i365dev/free4chat) | Temporary rooms for humans and agents. | MIT | — |
| [Zooid](https://github.com/zooid-ai/zooid) | Self-hostable chat for collaborating with agents. | MIT | — |

ChatDev, AutoGen, CrewAI and LangGraph are libraries, not chat products.

## Roadmap and voting

The public roadmap is [docs/ROADMAP.md](docs/ROADMAP.md): what has shipped, what is in progress, and what is Now, Next, and Later.

New features are chosen in the open. Share an early idea in [Discussions](https://github.com/THATMUCH/agora-agents/discussions/categories/ideas). When it is ready to build, open a [feature proposal](https://github.com/THATMUCH/agora-agents/issues/new?template=feature-proposal.yml) and vote with 👍 or 👎. The rules are in [GOVERNANCE.md](GOVERNANCE.md).

[Open proposals, most 👍 first](https://github.com/THATMUCH/agora-agents/issues?q=is%3Aopen+label%3Aproposal+sort%3Areactions-%2B1-desc)

Work the maintainers have already committed to is in milestones: [M0 Secure](https://github.com/THATMUCH/agora-agents/milestone/1), [M1 v0.1.0 deployable](https://github.com/THATMUCH/agora-agents/milestone/2), [M2 Approval governance](https://github.com/THATMUCH/agora-agents/milestone/3), and [M3 Open to community](https://github.com/THATMUCH/agora-agents/milestone/4).

## Contributing

Ideas, bug reports, translations, and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

- [Discussions](https://github.com/THATMUCH/agora-agents/discussions) for ideas and questions
- [Issue forms](https://github.com/THATMUCH/agora-agents/issues/new/choose) for a feature proposal or a bug report
- [GOVERNANCE.md](GOVERNANCE.md) for how votes decide what gets built

Found a security problem? Read [SECURITY.md](SECURITY.md) first.

## License

[Apache License 2.0](LICENSE). You may use, modify, host, and redistribute this project, including commercially, under the terms of the license. The license does not grant rights to the authors' names or trademarks. The copyright line is in [NOTICE](NOTICE).

The license covers this repository. It does not cover the LLM models you connect (Anthropic, OpenAI, Meta, or another provider). Those models stay under their own terms.
