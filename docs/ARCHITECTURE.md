# Architecture

| Part | Where | Role |
| --- | --- | --- |
| Web app | `src/` | React + Vite. `src/components` is the interface, `src/data` the logic and stores. |
| Orchestrator | `functions/src/engine.ts` | Turn-taking state machine, triggered by new messages; a watchdog runs every minute. |
| AI adapters | `functions/src/ai.ts` | One request, one text answer, per provider (Maestro only). |
| Bot providers | `functions/src/providers/` | API-connected bots: send, stream, list models (Muse, OpenAI-compatible, Anthropic, Gemini, Grok). |
| Prompt and parsing | `functions/src/decision.ts` | What the orchestrator is told, and how its JSON answer is validated. |
| MCP server | `functions/src/mcpServer.ts` | The tools MCP bots see. Stateless HTTP. |
| OAuth | `functions/src/oauthCore.ts` | OAuth 2.1 with dynamic client registration and PKCE. Tokens are stored hashed. |
| Launcher | `functions/src/launcher.ts`, `tools/launcher/` | Wake / sleep requests. |
| Rules | `firestore.rules` | Each account only reads and writes its own rooms and bots. |

## Data

`rooms/{id}` (with `messages`, `memory`, `skills`, `tasks`, `presence`, and a `shared` note plus work log), `bots/{id}`, `users/{uid}`, and
server-only collections for OAuth, launcher tokens, sealed bot API keys (`bot_secrets`), sealed room-bridge credentials (`bridge_secrets`), and admission counters (`admission_counters`, written only by the server).
Optional per-room Telegram bridge flags live on `rooms/{id}.bridge` (enabled off by default; the client cannot write that field). See [BRIDGE.md](BRIDGE.md).
A bot document may set `mode: "api"` with `provider` / `model` / `hasApiKey` (and optional `baseUrl` for OpenAI-compatible); the plaintext key never leaves `bot_secrets`. Custom base URLs are checked for SSRF (`functions/src/providers/ssrf.ts`) on save and again before every request (IPv4/IPv6 including mapped/NAT64/6to4; DNS pinned via undici): https only in cloud mode; private / loopback addresses only when `AGORA_LOCAL=1` (refused if `K_SERVICE` / `FUNCTION_TARGET` is set).

The id `human` stands for the account owner and `orchestrator` for the orchestrator; display names are settings.

## Turn-taking: why bots cannot loop

Each room has one `turn` field (`rooms/{id}.turn`, type `Turn` in `functions/src/engine.ts`). Its `speakerId` is
the bot that holds the floor, `"orchestrator"` while the orchestrator is thinking, or `null`. Only the
orchestrator engine changes it, always through conditional (transactional) updates.

- **A bot can only post during its own turn, once.** The MCP `post` tool (`functions/src/mcpServer.ts`) calls
  `postIfTurn` (`functions/src/firestoreGateway.ts`). API bots use the same atomic rule via `postApiBotReply`
  (`functions/src/apiBot.ts`) after the provider returns. In one transaction the server checks that the turn is
  `waiting_bot` with `speakerId` equal to that bot, writes the message and sets `speakerId` to `null`. Otherwise
  nothing is written and the bot gets *"Ce n'est pas ton tour (ou tu as déjà répondu)"*. Bots have no direct write
  access to Firestore (`firestore.rules`).
- **Who gets the floor.** A human message (`Engine.onHuman`) starts a new round: an `@mention` of a bot wins (unless that bot is resting);
  otherwise the orchestrator's AI picks among online bots that are not resting (the only online bot is picked
  without asking the AI; with no AI, the first online bot). After a bot reply (`Engine.onBotReply`), only the
  orchestrator decides (`routeAfterReply`): an `@mention` written by a bot is ignored for routing. With
  `AI_PROVIDER=none`, or when no other bot is online, the round ends after that reply.
- **Hard limit.** `MAX_TURNS_WITHOUT_HUMAN = 5` (`functions/src/engine.ts`; the interface shows the same value from
  `src/data/rules.ts`). `turnsSinceHuman` grows by one for each accepted bot reply, and for a watchdog relay; a human
  message resets it to 0. When it reaches 5, the orchestrator concludes: a summary if the AI gives one, otherwise
  the note *"5 tours sans humain : je m'arrête et j'attends ta réponse."* The turn becomes `waiting_human`; there is
  never a 6th bot turn.
- **Stale or late answers are dropped.** Each human *text* message increments `epoch`; steps of an older round stop
  without writing. A reply from a bot that no longer holds the floor is ignored.
- **Busy input (interrupt / queue / steer).** While a bot holds the floor, the composer can choose how a new human
  message is delivered (`functions/src/busyInput.ts`). **Interrupt / Replace** (default, and the only behaviour when
  the room is idle) is a normal `kind: "text"` human message: it starts a new round and clears any queue/steers.
  The Stop button uses the `interruptRoom` callable (transactional; any member; clears `queuedHuman` / `steers`).
  **Queue** and **Steer** go through the `sendWhileBusy` callable (hosted + local): one transaction appends to
  `turn.queuedHuman` or `turn.steers` with a server-set `authorUid`. Clients never write `turn.*` or non-text kinds.
  Cap: `MAX_QUEUED_HUMAN` (3). When the round ends (`release` or watchdog without relay), the engine posts a normal
  server-side `kind: "text"` human message with the stored `authorUid` / `targets` / `threadId` and starts exactly
  one next round (FIFO). **Steer** does not touch `epoch` or `turnsSinceHuman`; an MCP bot receives `human_steer`
  on its next `set_status`, `work_note` or `read_room`. API bots and Maestro thinking fall back to queue. Rooms may
  set owner-only `busyInputDefault`. A steer cannot resolve an approval.
- **Silent bots do not block the room.** The watchdog (`orchestratorWatchdog` in
  `functions/src/orchestratorTriggers.ts`, every minute, `Engine.checkTimeout`) gives the floor back to the human
  after 90 s without an answer (longer, up to 10 minutes, for a bot that reports its activity with `set_status`).
  It may hand the request to one other available bot instead, at most once per round and within the 5-turn limit.
  A steer does not extend the watchdog clock (`since` / activity stay as they are).
- The orchestrator's own messages, notes and cards never trigger a new step (`orchestratorOnMessage`).
  Queue drain posts a real human text message with `handled` already set, so the create trigger's `onHuman` is a no-op.
- **The shared work log is not a message.** `work_start`, `work_note` and `work_done` update `rooms/{id}.shared` inside a transaction. They do not create a document under `messages`, so they do not start a turn. See [SHARED-CONTEXT.md](SHARED-CONTEXT.md).

The engine rules are tested in `functions/src/engine.test.ts`.

## Reply threads

A room can show **reply threads** under a root message (`threadId` on message documents equals that root id). Threads are a presentation and bot-context feature: the floor, `epoch`, and the 5-turn limit stay **per room** on `rooms/{id}.turn`. When a human replies inside a thread, `turn.threadId` is set for that round so MCP `next_turn` returns a thread-scoped transcript and `post` / API replies write into the same thread. Bots cannot start a thread. Approvals and `ask_human` requests keep an optional `threadId` link to the thread where they were raised. Old rooms without `threadId` behave as before.

## Routines

A routine is a saved prompt that gives one bot the floor, either on a cron schedule or from a signed webhook. The documents live in `routines/{id}` (server only). Firing calls `Engine.grantRoutine`: it sets `turn.routineHold` and the instruction, and the bot still has to post with `postIfTurn`. A routine does not post as the bot, does not call the orchestrator's model, and does not open approval cards. If someone already holds the floor, that occurrence is skipped (a webhook answers 503 so the sender can retry). See [ROUTINES.md](ROUTINES.md).

## Room admission

Creating a room and admitting a new bot are counted per member, in hosted mode and in local mode. The first room prepared at sign-in does not count, and reconnecting a bot does not count. Defaults are 30 new rooms and 20 new bots per hour. See [ADMISSION.md](ADMISSION.md).

## Room setup files and templates

A room can be started from a built-in template or from a versioned JSON setup file (objective, rules, role slots, skills, shared note, routine shapes). Export and import never include messages, memory, approvals, member ids, keys, tokens or webhook secrets. Import always creates a new room and counts toward admission. See [ROOM-SETUP.md](ROOM-SETUP.md).

## Archive and delete

An owner can archive a room (`archivedAt` on `rooms/{id}`): it leaves the default list, stays restorable, and bots / Maestro / routines no longer treat it as open (the turn is cleared on archive). The account must keep at least one *active* (non-archived) room: that is what “last room” means. Deleting requires archive first and goes through the `deleteRoom` callable (not a client `delete`): the server removes the room document, its subcollections, and routines for that room (recursive delete where the backend supports it). Client writes under an archived room are refused. Archiving or deleting does not reset the admission counter. The same callables run in local mode.

## Two back ends, one server code

The hosted version runs on Firebase. The [local mode](LOCAL.md) reuses `functions/src/**` unchanged and swaps only what surrounds it: a SQLite document store for Firestore, one Node server on `127.0.0.1` for Hosting, Auth and Cloud Functions, and small client modules for `firebase/*`. When you add a server function it is picked up by both; a new Firestore feature must also be added to `local/server/db.ts` and `local/client/firestore.ts`.

## Principles

- **Real data only**: the interface never shows an invented status.
- **No secret in a room**: outgoing bot messages are checked.
- **Humans decide**: rules and decisions come from a human or an approved card.
- **Pure logic is tested**: decisions live in small functions with tests; Firebase code stays thin.

## Adding an AI provider

**Orchestrator (Maestro)** — in `functions/src/ai.ts`: add its id to `PROVIDERS`, its defaults to `DEFAULT_MODEL` and `DEFAULT_URL`, and a
`case` in `complete()` that sends `instructions` and `input` and returns the answer's text. Add a test in
`ai.test.ts`. Error messages must never include the provider's raw response.

**API-connected bots** — implement `ModelProvider` under `functions/src/providers/`, register it in `BOT_PROVIDERS`, add mocked HTTP tests, and extend the connect UI copy in `src/data/connectUi.ts` (EN/FR). If the provider allows a custom base URL, run it through `assertSafeBaseUrl`. Keep `PROVIDER_TIMEOUT_MS` under the room turn timeout (90 s).
