# Pending approvals and questions

A bot can ask the human to approve one action, or to answer a structured question. The request waits in a queue with a timeout. Cancelling the bot's session withdraws what is still open. The human can list what is waiting.

This is the queue behind [one inbox](https://github.com/THATMUCH/agora-agents/issues/42) and [terminal approvals](https://github.com/THATMUCH/agora-agents/issues/48). It does not run a shell, and it does not start a bot turn. Running commands is covered by the [terminal threat model](TERMINAL.md).

## Who may decide

- **Timeout denies.** An approval that is not answered in time is **denied**. A question is **cancelled** and has no answer. There is no setting that turns the timeout off. The default wait is 5 minutes, and the maximum is 10 minutes.
- **Only an authenticated human** may allow, reject, or answer. Membership is the room owner, plus any uid listed in `memberUids` on the room.
- **Expected deciders.** Every approval and question stores `requestedBy` (the human whose message started the turn when known, otherwise the bot's owner) and `expectedDeciders` (the uids allowed to decide). A decision stores `decidedBy` and `decidedAt`.
- **Requester is server-written.** `requestedBy` comes from `lastHumanUid` on the room document, set by the orchestrator (and in local mode by the UI write path) from the verified signed-in author of a human text message. Client-written `authorUid` / `ts` on messages are never ranked for routing. Members may only **create** human text messages (`authorId == "human"`, `authorUid == auth.uid`, `kind == "text"`, `ts` near now); they cannot update or delete messages, and they cannot post as a bot.
- **Latest speaker, not turn starter.** `lastHumanUid` is the author of the most recent accepted human text message in the room. If Alice asks a bot to act and another member posts before the approval card opens, that member becomes `requestedBy` for non-command cards. The field cannot be forged without posting for real. A future improvement is to freeze a `turn.starterUid` when the round starts.
- **Routing (default).** In a room with several humans, the card is addressed to the requester, then the bot's owner, and the room owner can always decide. Other members can see that the card is waiting for a named person, but only expected deciders get Allow / Reject. The room owner can set `approvalPolicy` to `any_member` to widen this to every member (today's behaviour). A single-person room always behaves as today: that one member is the only expected decider. When no stored expected decider is still a member, the card falls back to the room owner only (never to every member).
- **Terminal commands.** An approval with `kind: "command"` can only be decided by the person on whose machine it would run (the bot's owner), whatever the room setting says. This holds in local mode and on the hosted project.
- **Member messages use the owner's AI key.** Each human text message a member posts starts an orchestrator turn billed to the room owner's AI key and quota. Invite members only when that cost is acceptable.
- **Any member may interrupt.** The Stop control calls the `interruptRoom` callable, which any room member (owner or `memberUids` entry) may use. That matches members already being able to start a new round by posting a human text message. The system note is written by the server, not by the browser.
- **A bot cannot approve its own request**, and it cannot answer its own question. Bots have no resolve tool.
- **Single use.** The first terminal transition wins. A second allow or deny is refused.
- Enforcement is on the server (`resolvePending` → `authorizeResolver`), not only in the interface. The client cannot write `rooms/{room}/approvals` or `rooms/{room}/questions`. On the hosted project the Firestore rules say the same thing; members may read those documents and create human text messages, but cannot grant themselves an approval or edit existing messages.

A command is stored with its exact text and working folder. The label the human sees is that command, not a title the bot chose. `commandMayRun` returns the stored command only when the record is allowed. A denial, a cancellation, a timeout, or a different option does not run it.

## What a bot calls

The MCP server adds four tools. The bot's identity comes from its token.

| Tool | What it does |
| --- | --- |
| `request_approval` | Opens an approval (merge, deploy, command, or other) and waits. Pass `approval_id` to keep waiting on the same one. |
| `ask_human` | Asks a structured question (`string`, `number`, `boolean`, or `enum` fields) and waits. |
| `pending_items` | Lists that bot's own open requests in the room. |
| `cancel_my_requests` | Withdraws that bot's own open requests. Nothing is approved. |

`next_turn` also returns `room_id`, which these tools take as `room_id`.

## What the human calls

Signed-in callables (the same `/api/call/…` path as the other account actions):

- `resolvePending` with `{ kind: "approval", roomId, id, decision: { decision: "allow", optionId: "approve" } }` or `{ decision: "deny" }`.
- `resolvePending` with `{ kind: "question", roomId, id, answer: { action: "accept", content } }` or `{ action: "decline" }`.
- `listPending` returns the open approvals and questions in the rooms that person owns or belongs to.

A resolve from someone who is not an expected decider is refused with a plain-language message such as "This request is waiting for someone else to decide."

## On screen

An approval opened in a room appears at the bottom of that room's conversation, with the bot's name, the time left, who it is waiting for, the title and summary it wrote, and the exact command and folder. Allow / Reject are shown only to expected deciders. Once answered or timed out, it stays in the conversation as a short trace that names who decided when that is known.

![An approval card in the demo room](screenshots/approval-card.jpg)

- Text written by a bot is shown as plain text. Control characters, direction overrides, zero-width characters and unusual spaces are replaced by their code point, such as `⟨U+202E⟩`. Newlines and tabs in a command are marked.
- A command with hidden characters, several lines, or non-ASCII characters gets a warning above the buttons. The last one also fires on accented folder names. It is a prompt to read closely, not a verdict.
- Allowing does not run anything. The bot receives the answer and acts on its side.
- The interface shows the 50 most recent approvals of the open room. Requests in other rooms are not signalled yet, and questions (`ask_human`) have no screen yet.
- Card copy is available in English and French.

## Telegram bridge

When a room has the opt-in Telegram bridge enabled, opening an approval or question also sends a short notice to the configured chat. Answering still happens in Agora (or, for terminal commands, only in the desktop panel). Setup and threat model: [BRIDGE.md](BRIDGE.md).

## Inbox

`buildInbox` in `src/data/inbox.ts` groups, across rooms:

- `@mentions` of the human
- pending proposal cards already in the conversation
- open approvals and questions from this queue

Read ids live on the user document as `inboxReadIds` (at most 500). Marking something read does not post a message. A mention leaves the list once it is read. An approval or question stays until it is resolved, then it disappears. Nothing in this path gives a bot the floor.

The unified inbox ([#42](https://github.com/THATMUCH/agora-agents/issues/42), [#97](https://github.com/THATMUCH/agora-agents/issues/97)) should list "waiting for me" separately from "waiting for someone else" once that work lands; `expectedDeciders` is the field to use.

## Where it is stored

`rooms/{roomId}/approvals/{id}` and `rooms/{roomId}/questions/{id}`. The local app keeps those in the same SQLite document store as the rest of the room. A session index under `pending_index/` and a per-bot index under `pending_bots/` are server-only.

A bot may have 20 requests waiting at once, approvals and questions together, across all rooms and whatever session names it uses. A request stops counting once it is answered, cancelled, or past its deadline.

The in-process classes `ApprovalQueue` and `QuestionQueue` (`functions/src/pending/`) are the same rules for a long-lived process that can wait on a promise. The MCP server uses the stored board, because a Cloud Function does not keep a promise across requests.

Records that look like a secret (a key or a token) are refused and are not stored.
