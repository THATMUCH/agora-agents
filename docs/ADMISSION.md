# Room admission limit

Creating a room and admitting a new bot are counted per member. The same counter runs in both backends: a document in Firestore when the app is hosted, and the same document shape in the local SQLite store. Reconnecting a bot that already belongs to the member does not count. The room prepared at the first sign-in (`Général` in local mode) does not count either.

The gate is coarse. It is there so a burst of room creates or new bots cannot keep writing. It is not an identity system and it does not choose who may speak.

| Kind | What counts | Default | Environment |
| --- | --- | --- | --- |
| Room | Each room created from the app, or by a direct local write of a new `rooms/{id}` document | 30 per window | `ROOM_ADMISSION_BUDGET` |
| Bot | Each new bot (OAuth approval, one-time link, or a bot prepared by the desktop app) | 20 per window | `BOT_ADMISSION_BUDGET` |
| Window | Shared length for both kinds | 1 hour | `ADMISSION_WINDOW_MS` (milliseconds, at least 1, at most 7 days) |

A value that is missing, not an integer, or outside those bounds is ignored and the default is used. Raising a budget is how an operator loosens the gate. The two kinds do not share a counter: filling the room budget does not block a new bot.

A full window answers `resource-exhausted`. Local mode returns HTTP 429. The hosted callable uses the same error code. The interface shows the French message from the function. Waiting for the window to end is the recovery. Archiving a room, deleting a room, or removing bots does not reset the counter.

The counter documents live in `admission_counters/{id}`. The id is a hash of the kind and the member. Clients cannot read or write that collection (`firestore.rules` denies it, and the local UI allow-list does not include it).

Hosted room creation goes through the `createRoom` callable. A signed-in client cannot create a room document directly. Local mode uses that same callable, and a direct `/api/db/write` of a new room is counted too.

An optional fast checker can be passed to `allowRoomAdmission`. When it returns, that answer is final. When it throws, the database counter is used. When neither is configured, the attempt is allowed so a missing checker is not an outage. The shipped app always configures the database counter.

Origin: the two-step check (a fast checker, then a stored counter, and no outage when both are absent) is adapted from free4chat's pre-admission throttle (`app/src/common/admissionLimit.ts`, MIT, Copyright (c) 2021 Dawei Ma, https://github.com/i365dev/free4chat). The Agora code is a new implementation. See `functions/src/admission/limit.ts`.
