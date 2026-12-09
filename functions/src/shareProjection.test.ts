import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { containsSecret } from "./guards.js";
import { projectRoomShare, redactShareText, revealHiddenChars } from "./shareProjection.js";
import { escapeMdInline, markdownFence, renderShareHtml, renderShareMarkdown } from "./shareExport.js";
import { hashShareToken, isShareToken, newShareToken, SHARE_TOKEN_RE } from "./shareTokens.js";
import { allowShareRead, resetShareReadLimit, shareClientIp, shareReadLimitKeyCount } from "./shareRateLimit.js";
import { pickShareMessageWindow, SHARE_MESSAGE_LIMIT } from "./shareStore.js";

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

  it("prefers platform ip and the last X-Forwarded-For hop", () => {
    assert.equal(shareClientIp({ ip: "10.0.0.8", headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2" } }), "10.0.0.8");
    assert.equal(shareClientIp({ headers: { "x-forwarded-for": "1.1.1.1, 9.9.9.9" } }), "9.9.9.9");
    assert.equal(shareClientIp({ headers: { "x-forwarded-for": ["8.8.8.8", "7.7.7.7"] } }), "7.7.7.7");
    assert.equal(shareClientIp({}), "unknown");
  });

  it("caps distinct keys so forged identities cannot grow the map forever", () => {
    resetShareReadLimit();
    const now = 2_000_000;
    for (let i = 0; i < 10_050; i++) allowShareRead(`ip-${i}`, now);
    assert.ok(shareReadLimitKeyCount() <= 10_000);
  });
});

describe("pickShareMessageWindow", () => {
  it("keeps the newest messages for whole-room scope when more than the limit exist", () => {
    const messages = Array.from({ length: SHARE_MESSAGE_LIMIT + 20 }, (_, i) => ({
      id: `m${i}`,
      authorId: "human",
      kind: "text",
      text: `msg-${i}`,
      ts: i + 1,
    }));
    const window = pickShareMessageWindow(messages, 0);
    assert.equal(window.length, SHARE_MESSAGE_LIMIT);
    assert.equal(window[0]!.text, `msg-20`);
    assert.equal(window.at(-1)!.text, `msg-${SHARE_MESSAGE_LIMIT + 19}`);
    assert.ok(!window.some((m) => m.text === "msg-0"));
  });

  it("from-now scope keeps recent messages even when hundreds of older ones exist", () => {
    const sinceTs = 1_000;
    const old = Array.from({ length: SHARE_MESSAGE_LIMIT + 10 }, (_, i) => ({
      id: `old${i}`,
      text: `old-${i}`,
      ts: i + 1,
    }));
    const recent = [
      { id: "new1", text: "fresh-a", ts: sinceTs },
      { id: "new2", text: "fresh-b", ts: sinceTs + 5 },
    ];
    const window = pickShareMessageWindow([...old, ...recent], sinceTs);
    assert.deepEqual(
      window.map((m) => m.text),
      ["fresh-a", "fresh-b"],
    );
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

  it("uses a long enough fence and escapes inline markdown specials", () => {
    assert.equal(markdownFence("plain"), "```");
    assert.equal(markdownFence("has ``` inside"), "````");
    assert.equal(markdownFence("has ```` four"), "`````");
    assert.equal(escapeMdInline("# [Hi]_`<x>`*"), "\\# \\[Hi\\]\\_\\`\\<x\\>\\`\\*");

    const view = projectRoomShare(
      { name: "#Evil", description: "[click](https://evil.example)" },
      [
        {
          authorId: "human",
          kind: "text",
          text: "before\n```\n# injected\n[x](https://evil.example)\n```\nafter",
          ts: 1,
        },
      ],
      [],
      [{ text: "memory #1 with [link](https://evil.example)", kind: "fact" }],
      { sinceTs: 0, includeNote: false, includeMemory: true },
    );
    const md = renderShareMarkdown(view);
    assert.match(md, /^# \\#Evil/m);
    assert.ok(md.includes("\\[click\\]"));
    // Fence is longer than the inner ``` run, so the block stays closed.
    assert.ok(md.includes("````\nbefore\n```\n# injected"));
    assert.ok(md.includes("after\n````"));
    assert.equal((md.match(/^````$/gm) || []).length, 2);
    assert.ok(md.indexOf("````") < md.indexOf("# injected"));
    assert.ok(md.lastIndexOf("````") > md.indexOf("after"));
    assert.ok(md.includes("memory \\#1 with \\[link\\]"));
  });
});
