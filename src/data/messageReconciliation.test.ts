import { describe, expect, it } from "vitest";
import { mergeRoomAndEphemeralMessages, messagesForCommit, reconcileCanonicalRoomMessages, type TimelineMessage } from "./messageReconciliation";

function message(id: string | undefined, sequence: number | undefined, text: string, ts = 0): TimelineMessage & { text: string } {
  return { id, sequence, text, ts };
}

describe("reconcileCanonicalRoomMessages", () => {
  it("reuses the previous object when the id or the sequence is the same across a fresh snapshot", () => {
    const byId = message("message-1", 1, "one");
    const bySequence = message(undefined, 2, "two");
    const previous = [byId, bySequence];
    const next = [{ ...byId }, { ...bySequence }, message("message-3", 3, "three")];

    const reconciled = reconcileCanonicalRoomMessages(previous, next);

    expect(reconciled).toEqual(next);
    expect(reconciled[0]).toBe(byId);
    expect(reconciled[1]).toBe(bySequence);
    expect(reconciled[2]).toBe(next[2]);
  });

  it("does not reuse an object when the id and the sequence point at different messages", () => {
    const previousById = message("message-1", 1, "one");
    const previousBySequence = message("message-2", 2, "two");
    const next = message("message-1", 2, "conflicting snapshot");

    const [reconciled] = reconcileCanonicalRoomMessages([previousById, previousBySequence], [next]);

    expect(reconciled).toBe(next);

    const changedId = message("message-3", 2, "different canonical message");
    const [notReconciled] = reconcileCanonicalRoomMessages([previousBySequence], [changedId]);
    expect(notReconciled).toBe(changedId);
  });

  it("reuses the previous object when the id and sequence agree, even if the text changed", () => {
    const previous = message("message-1", 1, "one");
    const next = message("message-1", 1, "edited");

    expect(reconcileCanonicalRoomMessages([previous], [next])[0]).toBe(previous);
  });

  it("treats a changed sequence on the same id as a different message", () => {
    const previous = message("message-1", 1, "one");
    const next = message("message-1", 2, "one");

    const [reconciled] = reconcileCanonicalRoomMessages([previous], [next]);

    expect(reconciled).toBe(next);
  });

  it("ignores a sequence that is not a safe non-negative integer", () => {
    const previous = message("message-1", -1, "one");
    const next = { ...previous };
    const [reconciled] = reconcileCanonicalRoomMessages([previous], [next]);
    expect(reconciled).toBe(previous);

    const fractional = message(undefined, 1.5, "skip");
    const copy = { ...fractional };
    expect(reconcileCanonicalRoomMessages([fractional], [copy])[0]).toBe(copy);
  });

  it("does not mutate either list and keeps the incoming order", () => {
    const previous = [message("a", 1, "a")];
    const next = [message("b", 2, "b"), message("a", 1, "a")];
    reconcileCanonicalRoomMessages(previous, next);
    expect(previous.map((m) => m.id)).toEqual(["a"]);
    expect(next.map((m) => m.id)).toEqual(["b", "a"]);
    expect(reconcileCanonicalRoomMessages([], [])).toEqual([]);
  });
});

describe("messagesForCommit", () => {
  it("keeps the previous object when a snapshot repeats an unchanged message", () => {
    const previous = message("message-1", 1, "one", 10);
    const incoming = [{ ...previous }, message("message-2", 2, "two", 20)];

    const loaded = messagesForCommit([previous], incoming);

    expect(loaded[0]).toBe(previous);
    expect(loaded[1]).toBe(incoming[1]);
  });

  it("keeps the incoming object when the same id now carries different text", () => {
    const previous = message("message-1", 1, "pending", 10);
    const incoming = message("message-1", 1, "validated", 10);

    const [loaded] = messagesForCommit([previous], [incoming]);

    expect(loaded).toBe(incoming);
    expect(loaded.text).toBe("validated");
  });

  it("drops messages that left the snapshot and does not mutate the inputs", () => {
    const kept = message("b", 2, "b");
    const previous = [message("a", 1, "a"), kept];
    const incoming = [{ ...kept }];

    const loaded = messagesForCommit(previous, incoming);

    expect(loaded.map((m) => m.id)).toEqual(["b"]);
    expect(loaded[0]).toBe(kept);
    expect(previous.map((m) => m.id)).toEqual(["a", "b"]);
  });
});

describe("mergeRoomAndEphemeralMessages", () => {
  it("keeps every message from both lists and orders room sequences around an anchored local message", () => {
    const room = [message("room-1", 1, "first", 1), message("room-2", 3, "third", 3)];
    const local = [{ id: "file-1", afterSequence: 1, text: "file", ts: 99 }];

    const merged = mergeRoomAndEphemeralMessages(room, local);

    expect(merged.map((m) => m.id)).toEqual(["room-1", "file-1", "room-2"]);
    expect(room.map((m) => m.id)).toEqual(["room-1", "room-2"]);
    expect(local.map((m) => m.id)).toEqual(["file-1"]);
  });

  it("places an unanchored local message after sequenced room messages, ordered by timestamp", () => {
    const room = [message("room-1", 4, "room", 50)];
    const older = { id: "local-old", text: "old", ts: 10 };
    const newer = { id: "local-new", text: "new", ts: 30 };

    const merged = mergeRoomAndEphemeralMessages(room, [newer, older]);

    expect(merged.map((m) => m.id)).toEqual(["room-1", "local-old", "local-new"]);
  });

  it("orders two anchored local messages by their anchor, then by their original order", () => {
    const first = { id: "file-a", afterSequence: 2, text: "a", ts: 1 };
    const second = { id: "file-b", afterSequence: 2, text: "b", ts: 100 };

    expect(mergeRoomAndEphemeralMessages([], [second, first]).map((m) => m.id)).toEqual(["file-b", "file-a"]);
    expect(mergeRoomAndEphemeralMessages([], [first, { id: "file-c", afterSequence: 5, text: "c", ts: 0 }]).map((m) => m.id)).toEqual(["file-a", "file-c"]);
  });
});
