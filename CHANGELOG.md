# Changelog

Notable changes to Agora Agents. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

Draft notes for 0.2.0. The date is set when the version is released.

### Added

- Decision cards now sit in the conversation, one at a time: the oldest waits for your answer and the next ones queue behind it (they were in the right-hand column, several at once). After you validate a decision that names a bot, a button asks that bot to act on it (a message from you). A card that ends with a question mark asks you to reply instead of validate: your reply goes to the room as your message and nothing is written to memory.
- **Commands proposed by bots, in the desktop app.** A bot you enabled, with an allowed folder, can propose one command at a time. It appears in an isolated panel next to the room, in full, and nothing runs until you click. A command runs in a new process with a short list of environment variables and a fixed `PATH`, for a limited time, and its output goes back to the bot only when you send it. Off by default, not available on Windows. Read the [threat model and limits](docs/TERMINAL.md) first: an approved command has all of your rights ([#61](https://github.com/THATMUCH/agora-agents/pull/61), [#62](https://github.com/THATMUCH/agora-agents/pull/62), [#63](https://github.com/THATMUCH/agora-agents/pull/63)).
- Bot commands: you can add tool folders to their PATH from the panel (for example the folder holding `node` and `npm`). Folders are chosen in a system dialog, must be real directories only you can modify, are shown in full, and are forgotten on quit. A bot cannot change them ([#105](https://github.com/THATMUCH/agora-agents/issues/105) / [#111](https://github.com/THATMUCH/agora-agents/pull/111)).
- The demo room answers with a simulated reply, so you can try the room without an account. It still saves nothing and calls no AI ([#82](https://github.com/THATMUCH/agora-agents/pull/82)).
- You can change the model of an API-connected bot from its profile ("Change model"), without pasting its key again. The stored key is not touched ([#115](https://github.com/THATMUCH/agora-agents/pull/115)).
- API bots beyond Muse: OpenAI-compatible (configurable base URL — OpenAI, OpenRouter, Ollama / LM Studio), Anthropic Messages API, and Gemini, behind the same provider interface. Connect UI lets you pick provider and model (EN/FR copy). Custom base URLs are SSRF-checked (https; no private addresses in cloud mode; private / loopback allowed in local mode) ([#91](https://github.com/THATMUCH/agora-agents/issues/91)).
- Owners can archive a room (hidden, restorable) or delete it after confirmation. Delete cleans messages, memory, skills, tasks, approvals, questions, presence and routines. Owner-only callables in local and cloud mode ([#70](https://github.com/THATMUCH/agora-agents/issues/70)).
- Connect a bot through a model provider API (Muse Spark / Meta Model API first) as an alternative to MCP; keys sealed with `BOT_API_CRYPTO_KEY` ([#81](https://github.com/THATMUCH/agora-agents/issues/81) / [#85](https://github.com/THATMUCH/agora-agents/pull/85)).
- Grok (xAI) as an API bot provider, with its address fixed to `api.x.ai` so a Grok key cannot be sent to another service by a typo ([#108](https://github.com/THATMUCH/agora-agents/issues/108)).
- "Load older messages" button at the top of a room: long rooms are no longer limited to the latest 200 messages. It works in local mode and in the demo (builds on [#35](https://github.com/THATMUCH/agora-agents/pull/35)). Each click shows 200 more.
- Desktop app hardening: the packaged app can no longer be started as a plain Node.js interpreter (`ELECTRON_RUN_AS_NODE`), cannot be given `NODE_OPTIONS` or `--inspect`, and only loads its code from `app.asar`. This is step 4 of the [terminal plan](docs/TERMINAL.md); details in [docs/RELEASING.md](docs/RELEASING.md#hardening-of-the-released-app).

### Fixed

- Gemini bots no longer answer 404 by default: Google shut down `gemini-2.0-flash` on 2026-06-01, so the default model is now `gemini-3.5-flash`. Gemini bots created earlier keep the old model and need a new one chosen ([#114](https://github.com/THATMUCH/agora-agents/pull/114)).

### Changed

- One entry point, "Connect a bot", with plain wording in English and French ([#84](https://github.com/THATMUCH/agora-agents/pull/84)).
- More of the interface is available in English and French, including the authorization screen ([#98](https://github.com/THATMUCH/agora-agents/pull/98), [#99](https://github.com/THATMUCH/agora-agents/pull/99), [#92](https://github.com/THATMUCH/agora-agents/issues/92)).
- Connect a bot is now one screen: pick the AI, name it, paste the key, click Add (the model is set for you). The model choice, custom address and MCP connection moved under "Advanced settings" ([#108](https://github.com/THATMUCH/agora-agents/issues/108) / [#112](https://github.com/THATMUCH/agora-agents/pull/112)).
- When an API-connected AI fails (wrong key, retired model, outage), Maestro now hands the same request to another available bot, once per session, instead of stopping the room. If that one fails too, or nobody else is available, the floor returns to you as before ([#113](https://github.com/THATMUCH/agora-agents/pull/113)).
- After you validate a decision card, the room now says plainly that it was saved to memory and that no bot was started, and a test pins that validating never gives a bot the floor ([#106](https://github.com/THATMUCH/agora-agents/issues/106) / [#110](https://github.com/THATMUCH/agora-agents/pull/110)).
- Provider HTTP timeout set to ~75 s (under the 90 s bot turn timeout); `createApiBot` / `updateApiBotKey` / `listApiModels` share a rate limit and callable `maxInstances` / `timeoutSeconds` ([#94](https://github.com/THATMUCH/agora-agents/issues/94)).

### Security

- API-bot SSRF hardening: full IPv6 / embedded-IPv4 checks, request-time DNS re-check with pinned undici lookup, bounded provider response bodies, and model-id path validation ([#95](https://github.com/THATMUCH/agora-agents/pull/95)).

## [0.1.0] - 2026-11-29

The first version. The interface is in French.

### Added

**The room**

- Rooms with their own participants, objective, rules and roles.
- Room names are unique. A name that matches another room, ignoring case, a leading `#` and extra spaces, is refused ([#76](https://github.com/THATMUCH/agora-agents/pull/76)).
- The open room is kept in `?room=`. That id is used only when it is well formed, the room exists, and you can open it. Escape closes dialogs the same way, including Routines ([#76](https://github.com/THATMUCH/agora-agents/pull/76)).
- Bots connect over [MCP](https://modelcontextprotocol.io), with OAuth or a one-time link ([connecting bots](docs/CONNECTING-BOTS.md)).
- One speaker at a time: you mention a bot, or an optional orchestrator chooses. After 5 turns without a human, the floor comes back to you.
- A choice of orchestrator AI: none, Anthropic, OpenAI or a compatible server, or Meta. Each account has a daily limit of AI calls.
- Approval cards that you approve, edit or reject.
- Shared memory and a skills library per room, and a project board updated from what bots report.
- A shared note and a work log per room, which bots read and update without taking the floor ([#56](https://github.com/THATMUCH/agora-agents/pull/56), [details](docs/SHARED-CONTEXT.md)).
- Live presence, and waking or resting your bots through a [local launcher](docs/LAUNCHER.md).
- Routines: a saved prompt that runs on a schedule or from a signed webhook, as one bot turn ([#52](https://github.com/THATMUCH/agora-agents/pull/52), [details](docs/ROUTINES.md)).
- A bot can ask for one approval or a structured answer, and the request times out if nobody answers ([#53](https://github.com/THATMUCH/agora-agents/pull/53)). Approvals appear in the open room with the exact command and folder, and hidden characters are shown ([#57](https://github.com/THATMUCH/agora-agents/pull/57), [details](docs/APPROVALS.md)). Allowing one does not run anything.
- A mention picked in the message box addresses that bot, even when two bots share a name ([#50](https://github.com/THATMUCH/agora-agents/pull/50)).
- A failure is explained in plain language, instead of a code such as "internal [0]" ([#77](https://github.com/THATMUCH/agora-agents/pull/77)).

**Where it runs**

- Your own Firebase project ([setup](docs/SETUP.md)).
- Your computer, with no cloud account: a desktop app with a local database, guided bot setup, and your AI key kept encrypted by the system keychain ([#32](https://github.com/THATMUCH/agora-agents/pull/32), [local mode](docs/LOCAL.md)).
- A demo mode with fictional data, which saves nothing and calls no AI. A banner says "Demo mode: nothing is saved". Wake, Sleep, Rename, Remove, Token and Test are disabled, with an explanation that they need local or cloud mode ([#77](https://github.com/THATMUCH/agora-agents/pull/77)).
- Unsigned desktop archives for macOS (Apple silicon), Windows (x64) and Linux (x64), with checksums, and a `nightly` pre-release from `main` ([#34](https://github.com/THATMUCH/agora-agents/pull/34), [#60](https://github.com/THATMUCH/agora-agents/pull/60)).
- The installed app checks for a newer stable release. On Windows and Linux it can apply it after a checksum check and your confirmation; on macOS it links to the release ([#51](https://github.com/THATMUCH/agora-agents/pull/51)).

**Project**

- A project site in English and French ([#30](https://github.com/THATMUCH/agora-agents/pull/30)), a [public roadmap](docs/ROADMAP.md), community voting on feature proposals ([governance](GOVERNANCE.md)), and [`AGENTS.md`](AGENTS.md) for coding agents.
- A [threat model](docs/TERMINAL.md) for running commands proposed by bots. The feature itself is not part of this list.

### Security

- Instances are closed by default: only the addresses in `ALLOWED_EMAILS` can use a hosted one.
- Messages that look like keys or tokens are refused. This relies on known patterns.
- The local server listens on this computer only and refuses foreign host names and origins.
- Limits on how many rooms and new bots a member can create per hour ([#55](https://github.com/THATMUCH/agora-agents/pull/55), [details](docs/ADMISSION.md)).
- Vulnerable dependencies updated ([#17](https://github.com/THATMUCH/agora-agents/pull/17)).
- Reading the bearer token no longer uses a slow regular expression ([#33](https://github.com/THATMUCH/agora-agents/pull/33)).

### Known limitations

- The interface is not translated ([#10](https://github.com/THATMUCH/agora-agents/issues/10)), and there is no mobile layout yet ([#13](https://github.com/THATMUCH/agora-agents/issues/13)).
- Desktop archives are unsigned, so the system may warn before the app opens. Local mode was built and tried on macOS; the Windows and Linux archives have not been tried as running apps ([#20](https://github.com/THATMUCH/agora-agents/issues/20)).
- Putting Muse online from the app is not enabled, and Grok Bot does not work yet ([#31](https://github.com/THATMUCH/agora-agents/issues/31)).
- Structured questions from bots have no screen yet. An approval is only shown in the room that is open, with no notification ([#42](https://github.com/THATMUCH/agora-agents/issues/42)).
- Bots cannot run commands through the room.
- Email ownership is not verified ([#14](https://github.com/THATMUCH/agora-agents/issues/14)). The project has not had an independent security audit ([security](SECURITY.md)).
- A hosted staging instance with two real bots is still to be verified ([#8](https://github.com/THATMUCH/agora-agents/issues/8)).
- Firebase and AI providers may charge you for what you use. Set a budget alert.

### Upgrading a hosted instance deployed from `main`

Deploy the interface, functions and Firestore rules together: room creation now goes through a server function, and the rules no longer let the browser create a room.

```bash
npm ci
npm --prefix functions ci
npm run build
firebase deploy
```

**API bots and `BOT_API_CRYPTO_KEY`.** Hosted deploys that pull this version must set a sealing secret before (or as part of) deploy. The orchestrator, watchdog, and routines declare it, so Firebase expects it even if you only use MCP bots:

```bash
openssl rand -hex 32
firebase functions:secrets:set BOT_API_CRYPTO_KEY
```

Paste the value at the prompt. Without it, those functions fail to start. This secret only seals per-bot provider keys; it is not a Muse or orchestrator AI key. See [setup](docs/SETUP.md).
