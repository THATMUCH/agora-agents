# Room bridge (Telegram)

Opt-in bridge between one Agora room and one Telegram chat ([issue #134](https://github.com/THATMUCH/agora-agents/issues/134)). Off by default. This document covers what is implemented today and the threat model for that surface.

## What works today

- **Outbound:** when a bot opens an approval or a structured question in a room with the bridge enabled, Agora sends a short notice to the configured Telegram chat (room name, bot, title, expiry).
- **Inbound (allow-listed):** a text message from a Telegram user id on the allow-list is posted in the room as a human message labelled `[Telegram · @name] …`. Everyone else is dropped silently and counted (`droppedCount`). An allow-listed user has the **same chat authority as the room owner typing**: their text can `@mention` bots and start turns (and spend the owner's AI quota). The `[Telegram · …]` prefix is plain text and can be imitated in the message body; the durable identity is `bridgeSource` on the message document (and there is no `authorUid`, so bridge traffic is not treated as a signed-in member for approval routing).
- **Sealed credentials:** the bot token and webhook `secret_token` are sealed with `BOT_API_CRYPTO_KEY` in `bridge_secrets/{roomId}` (same AES-256-GCM scheme as `bot_secrets`). They are never returned to the browser and never logged.
- **One-click off:** disable or clear from the **Bridge Telegram** sidebar panel. Archiving a room disables the bridge; deleting a room removes the sealed secret.

## What is not in this step

- Slack and Discord (same shape later).
- Answering approvals or questions from Telegram buttons (including any path that could allow a terminal command).
- Mirroring ordinary room chat outbound.
- Voice, files, or end-to-end encryption through the bridge.

Terminal commands still require the isolated desktop panel. Notification text for `action.kind === "command"` says so explicitly.

## Setup (Telegram)

1. Create a bot with [@BotFather](https://t.me/BotFather). Copy the bot token once.
2. Add the bot to the target chat (or open a private chat with it) and note the chat id (a number; groups are often negative).
3. In Agora, open the room → **Bridge Telegram**:
   - Paste the bot token (shown once; the field clears after save).
   - Enter the chat id.
   - Enter the Telegram **user ids** allowed to write into the room (digits only, comma-separated). Your own id is not guessed for you.
   - Save, then **Activer**.
4. Hosted mode registers `setWebhook` on `https://<your-host>/bridge/telegram/<roomId>` with a server-generated `secret_token`.
5. Local mode can still **send** notices (outbound needs only egress). Inbound needs a reachable HTTPS URL; a `127.0.0.1` webhook is skipped. Tunnel limits for remote access are the same experimental path as [#31](https://github.com/THATMUCH/agora-agents/issues/31) / [LOCAL.md](LOCAL.md).

Permissions: the bot only needs to read messages in that chat and send messages. Do not grant payment or admin rights it does not need.

## Callables and HTTP

| Surface | Role |
| --- | --- |
| `getRoomBridge` | Public config for the owner (no secrets). |
| `configureRoomBridge` | Save chat id, allow-list, optional new token (sealed). |
| `setRoomBridgeEnabled` | One-click on/off. |
| `clearRoomBridge` | Wipe config + sealed secret. |
| `POST /bridge/telegram/{roomId}` | Telegram webhook. |

Local mode exposes the same callables under `/api/call/…` and the webhook under `/bridge/telegram/…`.

## Threat model

### Summary

- **Off by default.** Nothing leaves the room until the owner pastes a token, sets a chat id, and enables the bridge.
- **The new risk** is a third-party chat that can inject text into a room, and a bot token that can post into that chat.
- **Approvals from Telegram are not trusted.** This step never calls `resolvePending`. Terminal command execution still requires the isolated panel ([TERMINAL.md](TERMINAL.md)).
- **Inbound is untrusted:** same secret / length checks as bot posts, plus stripping of control and bidi characters.

### Starting point

| Today | Consequence for the bridge |
| --- | --- |
| API-bot keys are sealed in `bot_secrets` | Bridge tokens use the same crypto key and AAD binding (`bridge_secrets/{roomId}`) |
| Routine webhooks verify signatures and refuse replays | Telegram deliveries require `X-Telegram-Bot-Api-Secret-Token` and dedupe `update_id` |
| Only room members resolve approvals | External users are not members; they cannot resolve through this webhook |
| Client cannot write `shared` on a room | Client cannot write `bridge` either (Firestore rules + local `uiApi`) |

### Risks

| # | Scenario | Protection | What remains |
| --- | --- | --- | --- |
| 1 | Stolen bot token posts into the Telegram chat | Token sealed at rest; never sent to the client; disable/clear drops the webhook | **Medium.** Anyone who already has the token at BotFather can still use it outside Agora |
| 2 | Forged webhook injects messages | `secret_token` checked with a constant-time compare; opaque 401 | Low if the secret stays server-side |
| 3 | Non-allow-listed user or compromised account posts | Allow-list enforced server-side (before rate limit / delivery claim); others dropped and counted, not stored | **Medium.** An allow-listed phone is as trusted as the owner typing — including instructing bots |
| 4 | Hostile text (secrets, bidi, control characters) | `checkInboundText` refuses secrets / overlong text; strips dangerous chars but keeps newlines, tabs, and ZWJ | Medium. Encoded secrets can still look benign |
| 5 | Loop: bridged inbound triggers outbound copy of itself | Outbound today only notifies approvals/questions; messages carry `bridgeSource` for a future chat mirror | Low for this step |
| 6 | Approving a terminal command from Telegram | Not implemented; notices say to use the desktop panel | None for execution in this step |
| 7 | Flood of Telegram updates | Per-(room, user) inbound rate limits; atomic `update_id` claim only after accept/drop (not on 429) | Medium on a shared instance |
| 8 | Local mode with a public tunnel | Same tunnel caveats as remote MCP ([#31](https://github.com/THATMUCH/agora-agents/issues/31)); webhook only on the bridge path | **Medium.** A mis-exposed local server is a wider issue |
| 9 | Spoofed `[Telegram · …]` prefix in ordinary chat | Prefix is display-only; identity is `bridgeSource`. Do not treat the prefix as proof | Low |

**Out of scope:** malware already running under the owner's account; Telegram's own account takeover; Matrix / AGPL bridge code (ideas only, no code copied).

### Design constraints

1. Bridges stay **opt-in** and **per room**.
2. Secrets live only in `bridge_secrets/{roomId}`; public flags use `rooms/{id}.bridge`.
3. Inbound never grants a bot the floor by itself beyond posting as `human` (normal turn-taking applies).
4. Inbound never resolves approvals, never runs commands, never relays terminal output.
5. Provider hostname for Telegram is fixed (`api.telegram.org`).

### Replay keys and TTL

`bridge_deliveries/{roomId}_{updateId}` stores `expiresAt` (24 h). The minute scheduler (`runDueRoutines`) evicts expired rows (same pattern as `routineDeliveries`). On a hosted project you can also attach a Firestore TTL policy so the service deletes them without a sweep:

```bash
gcloud firestore fields ttls update expiresAt \
  --collection-group=bridge_deliveries \
  --enable-ttl
```

### Tests required before merging

- Sealed payload opens only with the right key and AAD; plaintext token never appears in public views or error strings.
- Wrong webhook secret → 401; nothing stored.
- Non-allow-listed sender → 204, `droppedCount` increments, no message document; does not starve allow-listed quota.
- Rate-limit 429 does not claim `update_id` (retry can still succeed).
- Allow-listed sender → labelled human message without `authorUid`; secrets refused; bidi stripped; newlines / ZWJ kept.
- Command approval notice text forbids Telegram approval.
- Client cannot write `rooms/{id}.bridge` (rules / `uiApi`).
- `droppedCount` / archive disable update only the counter or `bridge.enabled`, never the whole map.

## Related

- [APPROVALS.md](APPROVALS.md) — pending queue that triggers outbound notices.
- [TERMINAL.md](TERMINAL.md) — why commands cannot be approved from a chat bridge.
- [ROUTINES.md](ROUTINES.md) — webhook signature / replay pattern this bridge mirrors.
- [LOCAL.md](LOCAL.md) — local server, tunnel limits.
