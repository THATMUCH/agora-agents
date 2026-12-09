import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptTelegramInbound, roomIdFromBridgePath } from "./inbound.js";
import { resetBridgeRateLimits } from "./rateLimit.js";
import { verifyTelegramSecret } from "./telegram.js";

const SECRET = "webhook-secret-value-32chars-min!!";
const TOKEN = "123456:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw";

function headers(secret = SECRET): Record<string, string> {
  return { "x-telegram-bot-api-secret-token": secret };
}

function body(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    update_id: 1001,
    message: {
      message_id: 1,
      text: "hello from phone",
      chat: { id: -100, type: "group" },
      from: { id: 42, username: "alice", is_bot: false },
      ...((over.message as object) ?? {}),
    },
    ...over,
  });
}

function deps(over: {
  allowlist?: string[];
  enabled?: boolean;
  posts?: Record<string, unknown>[];
  dropped?: number[];
  seen?: Set<string>;
} = {}) {
  const posts: Record<string, unknown>[] = over.posts ?? [];
  const dropped: number[] = over.dropped ?? [];
  const seen = over.seen ?? new Set<string>();
  return {
    posts,
    dropped,
    deps: {
      cryptoKey: "a".repeat(64),
      now: () => 1_700_000_000_000,
      loadRoom: async () => ({
        ownerUid: "u1",
        name: "Demo",
        bridge: {
          enabled: over.enabled !== false,
          provider: "telegram",
          chatId: "-100",
          hasToken: true,
          allowlist: over.allowlist ?? ["42"],
          droppedCount: 0,
          notifyApprovals: true,
          notifyQuestions: true,
        },
      }),
      loadPayload: async () => ({ botToken: TOKEN, webhookSecret: SECRET }),
      postMessage: async (_roomId: string, data: Record<string, unknown>) => {
        posts.push(data);
      },
      bumpDropped: async () => {
        dropped.push(1);
      },
      seenDelivery: async (_roomId: string, updateId: string) => {
        if (seen.has(updateId)) return true;
        seen.add(updateId);
        return false;
      },
    },
  };
}

test("roomIdFromBridgePath reads the trailing segment", () => {
  assert.equal(roomIdFromBridgePath("/bridge/telegram/room_abc"), "room_abc");
  assert.equal(roomIdFromBridgePath("/bridge/telegram/room_abc?x=1"), "room_abc");
});

test("verifyTelegramSecret is constant-time shaped and opaque on failure", () => {
  assert.equal(verifyTelegramSecret(headers(), SECRET).ok, true);
  assert.equal(verifyTelegramSecret(headers("wrong"), SECRET).ok, false);
  assert.equal(verifyTelegramSecret({}, SECRET).ok, false);
});

test("inbound: wrong secret → 401, nothing stored", async () => {
  resetBridgeRateLimits();
  const { posts, dropped, deps: d } = deps();
  const status = await acceptTelegramInbound("room1", body(), headers("nope"), d);
  assert.equal(status, 401);
  assert.equal(posts.length, 0);
  assert.equal(dropped.length, 0);
});

test("inbound: non-allowlisted user is dropped and counted, not stored", async () => {
  resetBridgeRateLimits();
  const { posts, dropped, deps: d } = deps({ allowlist: ["99"] });
  const status = await acceptTelegramInbound("room1", body(), headers(), d);
  assert.equal(status, 204);
  assert.equal(posts.length, 0);
  assert.equal(dropped.length, 1);
});

test("inbound: allowlisted user posts a labelled human message", async () => {
  resetBridgeRateLimits();
  const { posts, dropped, deps: d } = deps();
  const status = await acceptTelegramInbound("room1", body(), headers(), d);
  assert.equal(status, 200);
  assert.equal(dropped.length, 0);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].authorId, "human");
  assert.equal(posts[0].kind, "text");
  assert.match(String(posts[0].text), /^\[Telegram · @alice\] hello from phone$/);
  assert.equal((posts[0].bridgeSource as { provider?: string })?.provider, "telegram");
});

test("inbound: hostile secret text is dropped without storage", async () => {
  resetBridgeRateLimits();
  const { posts, deps: d } = deps();
  const raw = body({
    message: {
      message_id: 2,
      text: "here is sk-abcdefghijklmnopqrstuvwxyz",
      chat: { id: -100, type: "group" },
      from: { id: 42, username: "alice", is_bot: false },
    },
    update_id: 2002,
  });
  const status = await acceptTelegramInbound("room1", raw, headers(), d);
  assert.equal(status, 204);
  assert.equal(posts.length, 0);
});

test("inbound: bidi / control characters are stripped before storage", async () => {
  resetBridgeRateLimits();
  const { posts, deps: d } = deps();
  const raw = body({
    message: {
      message_id: 3,
      text: "safe\u202Etext",
      chat: { id: -100, type: "group" },
      from: { id: 42, username: "alice", is_bot: false },
    },
    update_id: 2003,
  });
  const status = await acceptTelegramInbound("room1", raw, headers(), d);
  assert.equal(status, 200);
  assert.match(String(posts[0].text), /safetext/);
  assert.equal(String(posts[0].text).includes("\u202E"), false);
});

test("inbound: disabled bridge refuses with 401", async () => {
  resetBridgeRateLimits();
  const { posts, deps: d } = deps({ enabled: false });
  const status = await acceptTelegramInbound("room1", body(), headers(), d);
  assert.equal(status, 401);
  assert.equal(posts.length, 0);
});

test("inbound: replayed update_id is accepted once only", async () => {
  resetBridgeRateLimits();
  const { posts, deps: d } = deps();
  assert.equal(await acceptTelegramInbound("room1", body(), headers(), d), 200);
  assert.equal(await acceptTelegramInbound("room1", body(), headers(), d), 200);
  assert.equal(posts.length, 1);
});
