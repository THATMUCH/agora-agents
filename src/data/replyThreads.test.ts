import { describe, expect, it } from "vitest";
import { isThreadReply, mainTimelineMessages, messagesInThread, repliesInThread, replyPreview, searchFocusTarget } from "./replyThreads";

const msgs = [
  { id: "root", authorId: "atlas", text: "API ready", ts: 1 },
  { id: "r1", authorId: "human", text: "Which tests?", ts: 2, threadId: "root" },
  { id: "main", authorId: "human", text: "Next topic", ts: 3 },
  { id: "r2", authorId: "atlas", text: "Twelve unit tests.", ts: 4, threadId: "root" },
  { id: "other", authorId: "nova", text: "Screen next", ts: 5 },
];

describe("replyThreads", () => {
  it("treats missing threadId as main timeline", () => {
    expect(isThreadReply({})).toBe(false);
    expect(isThreadReply({ threadId: "" })).toBe(false);
    expect(isThreadReply({ threadId: "root" })).toBe(true);
  });

  it("keeps only roots and unthreaded messages on the main timeline", () => {
    expect(mainTimelineMessages(msgs).map((m) => m.id)).toEqual(["root", "main", "other"]);
  });

  it("keeps proposal cards visible on the main timeline even when threaded", () => {
    const withProposal = [
      ...msgs,
      { id: "p1", authorId: "orchestrator", kind: "proposal", text: "Merge?", ts: 6, threadId: "root" },
    ];
    expect(mainTimelineMessages(withProposal).map((m) => m.id)).toContain("p1");
  });

  it("lists root plus replies for a thread", () => {
    expect(messagesInThread(msgs, "root").map((m) => m.id)).toEqual(["root", "r1", "r2"]);
    expect(repliesInThread(msgs, "root").map((m) => m.id)).toEqual(["r1", "r2"]);
  });

  it("builds a reply preview with count and last speaker", () => {
    expect(replyPreview(msgs, "root")).toEqual({ count: 2, lastAuthorId: "atlas" });
    expect(replyPreview(msgs, "main")).toBeNull();
    expect(replyPreview(msgs, "missing")).toBeNull();
  });

  it("opens the thread panel for a search hit on a reply, not the main timeline", () => {
    expect(searchFocusTarget(msgs, "r1")).toEqual({ kind: "thread", rootId: "root", replyId: "r1" });
    expect(searchFocusTarget(msgs, "root")).toEqual({ kind: "timeline", messageId: "root" });
    expect(searchFocusTarget(msgs, "main")).toEqual({ kind: "timeline", messageId: "main" });
    expect(searchFocusTarget(msgs, "missing")).toBeNull();
    expect(mainTimelineMessages(msgs).some((m) => m.id === "r1")).toBe(false);
  });
});
