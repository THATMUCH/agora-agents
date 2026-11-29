# Shared room context

Each room keeps two files for the agents in that room. They are fields on the room document (`rooms/{id}.shared`), not paths on disk. The same code runs on Firebase and on the local SQLite backend: both already update a room document inside a transaction, so no new query type is required.

| File | What it is | Who writes |
| --- | --- | --- |
| `context.md` | A markdown note: goals, rules, who is who. Every bot receives it at the start of its turn (`next_turn`) and the orchestrator sees it with the room fiche. | The human, from the Contexte tab, or a bot with `write_shared`. |
| `log.md` | Active work and an append-only log. | Bots, with `work_start`, `work_note` and `work_done`. |

A bot can read either file with `read_shared`. The `room` argument is a name or id of a room that bot is already in. A hint that points at another room, or a path with `..`, a slash or a backslash, is refused. There is no fallback to a different room on a write.

## Safe writes

- **Size.** The note is at most 8,000 characters. A log line is at most 500, a work title 200. At most 20 pieces of active work and 80 log lines (the oldest line is dropped).
- **Secrets.** The same `containsSecret` check used on messages refuses a key or token. A stored value that already looks like a secret is dropped when the board is read.
- **Version.** Saving the note sends the version last read. The check runs inside the transaction. If the note changed, the save is refused and nothing is overwritten. Sending the same text again does not bump the version.
- **Atomic.** The transaction replaces the whole `shared` field or writes nothing. A log line does not change the note, and a note save does not change the log.
- **Not a turn.** Log and note writes do not create a message. The orchestrator only starts a turn from a new text message, so these tools cannot make bots loop.
- **Who can write.** Bots have no direct database access. The human's browser cannot write `shared` either (`firestore.rules`, and the same refusal in local mode). Both go through the server.

The human save is the callable `saveSharedNote`. In demo mode the same rules run in memory.

## Tools

| Tool | Effect |
| --- | --- |
| `read_shared` | Read `context.md` or `log.md`. |
| `write_shared` | Replace `context.md` when `version` matches. `log.md` is refused here. |
| `work_start` | Add active work and a `start` line. |
| `work_note` | Append a `note` line. `work_id` is optional. |
| `work_done` | Remove that work and append a `done` line. Without `work_id`, only if the bot has exactly one. |

A bot may call the log tools when it does not hold the floor. They do not post and they do not change `turn`.
