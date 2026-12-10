// Read-only room share: export + enable/disable/rotate + public GET (after `npm run local:build`).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const { startServer } = createRequire(import.meta.url)(join(here, "..", "dist", "app", "server.cjs"));
const dir = mkdtempSync(join(tmpdir(), "salon-room-share-"));
const server = await startServer({ dataDir: dir, uiDir: join(here, "..", "dist", "app", "ui"), port: 0 });

after(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

const cookie = () => `${server.cookieName}=${server.uiToken}`;
const ui = async (path, body) => {
  const res = await fetch(server.origin + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie() },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

test("export projects a sample room; live link is revocable and empty for unknown tokens", async () => {
  const created = await ui("/api/call/createRoom", { name: "Share Lab" });
  assert.equal(created.status, 200);
  const roomId = created.body.data.id;

  // Seed via admin store: share export fixtures are not client creates.
  await server.db.doc(`rooms/${roomId}/messages/m1`).set({
    authorId: "human",
    authorUid: "local",
    kind: "text",
    text: "hello share",
    ts: 10,
  });
  await server.db.doc(`rooms/${roomId}/messages/m2`).set({
    authorId: "human",
    authorUid: "local",
    kind: "text",
    text: "sk-abcdefghijklmnopqrstuvwxyz1234",
    ts: 20,
  });
  await server.db.doc(`rooms/${roomId}/approvals/a1`).set({
    agentId: "atlas",
    agentName: "Atlas",
    title: "Deploy",
    status: "allowed",
    createdAt: 15,
    expiresAt: 999999,
    action: { kind: "command", summary: "restart app", command: "sudo reboot", cwd: "/secret" },
  });
  await server.db.doc(`rooms/${roomId}`).update({
    shared: { note: "board note", noteVersion: 1, active: [], log: [], logVersion: 0, noteUpdatedAt: 1, noteUpdatedBy: "human" },
  });

  // Client cannot write share metadata.
  assert.equal((await ui("/api/db/write", { op: "update", path: `rooms/${roomId}`, data: { share: { enabled: true } } })).status, 403);

  const exported = await ui("/api/call/exportRoomShare", {
    roomId,
    format: "html",
    scope: "whole",
    includeNote: true,
    includeMemory: false,
  });
  assert.equal(exported.status, 200);
  const html = exported.body.data.content;
  assert.match(html, /Share Lab/);
  assert.match(html, /hello share/);
  assert.match(html, /\[redacted\]/);
  assert.match(html, /board note/);
  assert.match(html, /noindex/);
  assert.match(html, /Read-only view/);
  assert.ok(!html.includes("sudo reboot"));
  assert.ok(!html.includes("/secret"));
  assert.ok(!html.includes("sk-abcdefghijklmnop"));
  assert.equal(exported.body.data.filename, "share-lab-share.html");

  const md = await ui("/api/call/exportRoomShare", { roomId, format: "markdown", includeNote: false });
  assert.equal(md.status, 200);
  assert.match(md.body.data.content, /Read-only export/);
  assert.ok(!md.body.data.content.includes("board note"));

  const enabled = await ui("/api/call/enableRoomShare", { roomId, scope: "whole", includeNote: true });
  assert.equal(enabled.status, 200);
  const token = enabled.body.data.token;
  assert.match(token, /^shr_[0-9a-f]{48}$/);
  assert.equal(enabled.body.data.share.enabled, true);

  const live = await fetch(`${server.origin}/share/${token}`);
  assert.equal(live.status, 200);
  const liveHtml = await live.text();
  assert.match(liveHtml, /hello share/);
  assert.equal(live.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.match(live.headers.get("content-security-policy") || "", /default-src 'none'/);

  // Unknown / malformed tokens get the same empty answer.
  const unknown = await fetch(`${server.origin}/share/shr_${"0".repeat(48)}`);
  assert.equal(unknown.status, 404);
  assert.match(await unknown.text(), /Not found/);
  const bad = await fetch(`${server.origin}/share/not-a-token`);
  assert.equal(bad.status, 404);

  const rotated = await ui("/api/call/rotateRoomShare", { roomId });
  assert.equal(rotated.status, 200);
  const oldLive = await fetch(`${server.origin}/share/${token}`);
  assert.equal(oldLive.status, 404);
  assert.equal((await fetch(`${server.origin}/share/${rotated.body.data.token}`)).status, 200);

  await ui("/api/call/disableRoomShare", { roomId });
  assert.equal((await fetch(`${server.origin}/share/${rotated.body.data.token}`)).status, 404);

  // Archived rooms stop being shared even if an index entry lingered.
  const again = await ui("/api/call/enableRoomShare", { roomId, scope: "whole" });
  assert.equal(again.status, 200);
  // Need a second room so archive is allowed.
  await ui("/api/call/createRoom", { name: "Other" });
  await ui("/api/call/archiveRoom", { roomId });
  assert.equal((await fetch(`${server.origin}/share/${again.body.data.token}`)).status, 404);
});

test("long rooms keep the newest messages; from-now scope ignores older backlog", async () => {
  const created = await ui("/api/call/createRoom", { name: "Long Share" });
  assert.equal(created.status, 200);
  const roomId = created.body.data.id;

  // More than the 500-message share window. Seed as non-human so the
  // orchestrator does not append a reply per write and crowd out the window.
  const ops = [];
  for (let i = 0; i < 520; i++) {
    ops.push({
      type: "set",
      path: `rooms/${roomId}/messages/old${i}`,
      data: { authorId: "seed-bot", kind: "text", text: `old-${i}`, ts: i + 1 },
    });
  }
  await server.db.write(ops);

  const whole = await ui("/api/call/exportRoomShare", { roomId, format: "html", scope: "whole" });
  assert.equal(whole.status, 200);
  const wholeHtml = whole.body.data.content;
  assert.match(wholeHtml, /<pre>old-519<\/pre>/);
  assert.match(wholeHtml, /<pre>old-20<\/pre>/);
  assert.doesNotMatch(wholeHtml, /<pre>old-0<\/pre>/);
  assert.doesNotMatch(wholeHtml, /<pre>old-19<\/pre>/);

  const enabled = await ui("/api/call/enableRoomShare", { roomId, scope: "fromNow" });
  assert.equal(enabled.status, 200);
  const token = enabled.body.data.token;
  const sinceTs = enabled.body.data.share.sinceTs;
  assert.ok(sinceTs > 0);

  await server.db.doc(`rooms/${roomId}/messages/fresh1`).set({
    authorId: "seed-bot",
    kind: "text",
    text: "fresh-after-share",
    ts: sinceTs + 10,
  });

  const live = await fetch(`${server.origin}/share/${token}`);
  assert.equal(live.status, 200);
  const liveHtml = await live.text();
  assert.match(liveHtml, /fresh-after-share/);
  assert.ok(!liveHtml.includes("old-519"));
  assert.ok(!liveHtml.includes("old-0"));
});
