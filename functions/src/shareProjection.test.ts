import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { containsSecret } from "./guards.js";
import { projectRoomShare, redactShareText, revealHiddenChars } from "./shareProjection.js";
import { renderShareHtml, renderShareMarkdown } from "./shareExport.js";
import { hashShareToken, isShareToken, newShareToken, SHARE_TOKEN_RE } from "./shareTokens.js";
import { allowShareRead, resetShareReadLimit } from "./shareRateLimit.js";

describe("share tokens", () => {
  it("mint unguessable shr_ tokens and hash them", () => {
    const a = newShareToken();
    const b = newShareToken();
    assert.match(a, SHARE_TOKEN_RE);
    assert.notEqual(a, b);
    assert.equal(isShareToken(a), true);
    assert.equal(isShareToken("sal_" + "a".repeat(48)), false);
    assert.equal(isShareToken("shr_short"), false);
    assert.equal(hashShareToken(a).length, 64);
    assert.notEqual(hashShareToken(a), a);
  });
});

describe("share rate limit", () => {
  it("allows a burst then denies", () => {
    resetShareReadLimit();
    const now = 1_000_000;
    for (let i = 0; i < 60; i++) assert.equal(allowShareRead("1.2.3.4", now + i), true);
    assert.equal(allowShareRead("1.2.3.4", now + 61), false);
    assert.equal(allowShareRead("9.9.9.9", now + 61), true);
  });
});

describe("revealHiddenChars / redactShareText", () => {
  it("marks bidi, zero-width, and control characters", () => {
    assert.equal(revealHiddenChars("a\u202Eb"), "a⟨U+202E⟩b");
    assert.equal(revealHiddenChars("x\u200By"), "x⟨U+200B⟩y");
    assert.equal(revealHiddenChars("a\u0000b"), "a⟨U+0000⟩b");
    assert.equal(revealHiddenChars("ok line"), "ok line");
  });

  it("redacts secret-like text on the read path", () => {
    const key = "LLM_1234567890123456_abcdefghijklmnop";
    assert.ok(containsSecret(key));
    assert.equal(redactShareText(`here is ${key}`), "[redacted]");
    assert.equal(redactShareText("sk-abcdefghijklmnopqrstuvwxyz"), "[redacted]");
    assert.equal(redactShareText("sab_" + "a".repeat(32)), "[redacted]");
    assert.equal(redactShareText("safe message"), "safe message");
    assert.equal(redactShareText("a\u202Esecret"), "a⟨U+202E⟩secret");
  });
});

describe("projectRoomShare whitelist", () => {
  const room = {
    name: "Lab",
    description: "demo",
    ownerUid: "owner-should-not-leak",
    shared: { note: "public note", noteVersion: 1, log: [], active: [] },
  };

  it("projects messages without ids, detail, chips, or secrets", () => {
    const view = projectRoomShare(
      room,
      [
        { id: "m1", authorId: "human", kind: "text", text: "hello", ts: 10, detail: "rm -rf /", chips: [{ kind: "file", label: "x" }] },
        { id: "m2", authorId: "bot-1", kind: "text", text: "sk-abcdefghijklmnopqrstuvwxyz1234", ts: 20 },
        { id: "m3", authorId: "orchestrator", kind: "system", text: "turn", ts: 30 },
        { id: "m4", authorId: "bot-1", kind: "proposal", text: "Ship it?", status: "validated", ts: 40 },
        { id: "m5", authorId: "human", kind: "text", text: "old", ts: 5 },
      ],
      [
        {
          id: "a1",
          agentId: "bot-1",
          agentName: "Atlas",
          title: "Deploy",
          status: "allowed",
          createdAt: 25,
          expiresAt: 100,
          action: { kind: "command", summary: "restart", command: "sudo reboot", cwd: "/secret" },
        },
      ],
      [{ text: "private fact", kind: "fact", source: "human@example.com" }],
      { sinceTs: 10, includeNote: true, includeMemory: false, botNames: { "bot-1": "Atlas" }, now: 50 },
    );

    assert.equal(view.readOnly, true);
    assert.equal(view.roomName, "Lab");
    assert.equal(view.memory, null);
    assert.equal(view.note, "public note");
    assert.equal(view.messages.length, 4);
    assert.equal(view.messages[0]!.author, "Admin");
    assert.equal(view.messages[0]!.text, "hello");
    assert.ok(!("detail" in view.messages[0]!));
    assert.ok(!("chips" in view.messages[0]!));
    assert.equal(view.messages[1]!.text, "[redacted]");
    assert.equal(view.messages[1]!.author, "Atlas");
    assert.equal(view.messages[3]!.status, "validated");

    assert.equal(view.approvals.length, 1);
    assert.equal(view.approvals[0]!.kind, "command");
    assert.equal(view.approvals[0]!.summary, "restart");
    assert.ok(!("command" in view.approvals[0]!));
    assert.ok(!("cwd" in view.approvals[0]!));
    assert.ok(!("agentId" in view.approvals[0]!));

    const json = JSON.stringify(view);
    assert.ok(!json.includes("owner-should-not-leak"));
    assert.ok(!json.includes("sudo reboot"));
    assert.ok(!json.includes("/secret"));
    assert.ok(!json.includes("human@example.com"));
    assert.ok(!json.includes("rm -rf"));
    assert.ok(!json.includes("sk-abcdefghijklmnop"));
  });

  it("omits memory unless opted in, and redacts secret memory", () => {
    const view = projectRoomShare(
      room,
      [],
      [],
      [
        { text: "ok fact", kind: "fact" },
        { text: "AIza" + "A".repeat(35), kind: "rule" },
      ],
      { sinceTs: 0, includeNote: false, includeMemory: true },
    );
    assert.equal(view.note, null);
    assert.deepEqual(view.memory, [{ text: "ok fact", kind: "fact" }, { text: "[redacted]", kind: "rule" }]);
  });

  it("applies control and bidi scrubbing in projected fields", () => {
    const view = projectRoomShare(
      { name: "R\u202Eoom", description: "d\u200Bescr" },
      [{ authorId: "human", kind: "text", text: "hi\u0007there", ts: 1 }],
      [
        {
          agentName: "A\u202Etlas",
          title: "T\u200Bitle",
          status: "denied",
          createdAt: 1,
          expiresAt: 2,
          action: { kind: "other", summary: "s\u0000um" },
        },
      ],
      [],
      { sinceTs: 0, includeNote: false, includeMemory: false },
    );
    assert.match(view.roomName, /⟨U\+202E⟩/);
    assert.match(view.description, /⟨U\+200B⟩/);
    assert.match(view.messages[0]!.text, /⟨U\+0007⟩/);
    assert.match(view.approvals[0]!.agentName, /⟨U\+202E⟩/);
    assert.match(view.approvals[0]!.title, /⟨U\+200B⟩/);
    assert.match(view.approvals[0]!.summary, /⟨U\+0000⟩/);
  });
});

describe("share export rendering", () => {
  it("emits self-contained HTML without third-party URLs or write controls", () => {
    const view = projectRoomShare(
      { name: "Demo", description: "desc", shared: { note: "n" } },
      [{ authorId: "human", kind: "text", text: "<script>alert(1)</script>", ts: 1 }],
      [],
      [],
      { sinceTs: 0, includeNote: true, includeMemory: false },
    );
    const html = renderShareHtml(view);
    assert.match(html, /noindex/);
    assert.match(html, /Read-only view/);
    assert.ok(!html.includes("<script>alert"));
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(!/https?:\/\//i.test(html.replace(/^[\s\S]*?<title>/, "").replace(/<\/title>[\s\S]*$/, "")));
    assert.ok(!html.includes("cdn."));
    assert.ok(!html.includes("googleapis"));
    assert.ok(!html.includes('type="submit"'));
    assert.ok(!html.includes("/mcp"));

    const md = renderShareMarkdown(view);
    assert.match(md, /Read-only export/);
    assert.ok(md.includes("<script>alert(1)</script>"));
  });
});
