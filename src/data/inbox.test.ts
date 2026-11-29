import { describe, expect, it } from "vitest";
import { buildInbox, markAllRead, markRead, normalizeReadIds, type InboxMessage } from "./inbox";

const message = (extra: Partial<InboxMessage> = {}): InboxMessage => ({
  id: "m1",
  roomId: "general",
  authorId: "atlas",
  kind: "text",
  text: "@Admin can you look?",
  ts: 10,
  ...extra,
});

describe("inbox", () => {
  it("groups mentions, pending cards and bot questions across rooms, and drops what is handled", () => {
    const inbox = buildInbox({
      humanNames: ["Admin"],
      messages: [
        message(),
        message({ id: "old", roomId: "ship", text: "Approved already", kind: "proposal", status: "validated", ts: 1 }),
        message({ id: "card", roomId: "ship", text: "Merge the branch", kind: "proposal", status: "pending", ts: 30 }),
        message({ id: "self", authorId: "human", text: "@Admin note to self", ts: 40 }),
        message({ id: "note", kind: "system", text: "@Admin system", ts: 50 }),
      ],
      approvals: [
        { id: "a1", roomId: "general", title: "git status (/work)", ts: 20, status: "pending" },
        { id: "a2", roomId: "general", title: "done", ts: 20, status: "denied" },
      ],
      questions: [
        { id: "q1", roomId: "ship", title: "Which day?", ts: 25, state: "pending" },
        { id: "q2", roomId: "ship", title: "answered", ts: 25, state: "accepted" },
      ],
    });

    expect(inbox.groups.map((group) => group.roomId)).toEqual(["ship", "general"]);
    expect(inbox.groups[0].items.map((item) => item.kind)).toEqual(["approval", "question"]);
    expect(inbox.groups[1].items.map((item) => [item.kind, item.title])).toEqual([
      ["approval", "git status (/work)"],
      ["mention", "@Admin can you look?"],
    ]);
    expect(inbox.unread).toBe(4);
  });

  it("marks items read without removing an approval that still needs a decision", () => {
    const first = buildInbox({
      humanNames: ["Admin"],
      messages: [message()],
      approvals: [{ id: "a1", roomId: "general", title: "git status (/work)", ts: 20, status: "pending" }],
    });
    const read = markAllRead({ readIds: [] }, first);
    const after = buildInbox({
      humanNames: ["Admin"],
      messages: [message()],
      approvals: [{ id: "a1", roomId: "general", title: "git status (/work)", ts: 20, status: "pending" }],
      read,
    });
    expect(after.groups.flatMap((group) => group.items).map((item) => item.kind)).toEqual(["approval"]);
    expect(after.unread).toBe(0);
    expect(after.groups[0].items[0].unread).toBe(false);

    const one = markRead({ readIds: [] }, ["mention:general:m1"]);
    expect(one.readIds).toEqual(["mention:general:m1"]);
    expect(markRead(one, ["mention:general:m1"]).readIds).toEqual(["mention:general:m1"]);
  });

  it("keeps read ids bounded and ignores junk", () => {
    expect(normalizeReadIds(["ok", "", 4, "x".repeat(201), "ok"])).toEqual(["ok"]);
    const ids = Array.from({ length: 600 }, (_, index) => `id-${index}`);
    expect(normalizeReadIds(ids)).toHaveLength(500);
    expect(normalizeReadIds(ids)[0]).toBe("id-100");
    expect(buildInbox({}).unread).toBe(0);
  });
});
