import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptTelegramInbound, bridgeInboundMessage, roomIdFromBridgePath } from "./inbound.js";
import { resetBridgeRateLimits } from "./rateLimit.js";
import { hasTelegramSecretHeader, verifyTelegramSecret } from "./telegram.js";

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
  claimed?: string[];
  released?: string[];
  postFail?: boolean;
  claimImpl?: (roomId: string, updateId: string, now: number) => Promise<"new" | "duplicate">;
} = {}) {
  const posts: Record<string, unknown>[] = over.posts ?? [];
  const dropped: number[] = over.dropped ?? [];
  const claimed: string[] = over.claimed ?? [];
  const released: string[] = over.released ?? [];
  const seen = new Set<string>();
  return {
    posts,
    dropped,
    claimed,
    released,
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
        if (over.postFail) throw new Error("write failed");
        posts.push(data);
      },
      bumpDropped: async () => {
        dropped.push(1);
      },
      claimDelivery:
        over.claimImpl ??
        (async (_roomId: string, updateId: string) => {
          claimed.push(updateId);
          if (seen.has(updateId)) return "duplicate";
          seen.add(updateId);
          return "new";
        }),
      releaseDelivery: async (_roomId: string, updateId: string) => {
        released.push(updateId);
        seen.delete(updateId);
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

test("inbound: invalid roomId is 401 before any load (no path traversal 500)", async () => {
  resetBridgeRateLimits();
  let loads = 0;
  const status = await acceptTelegramInbound("..", body(), headers(), {
    loadRoom: async () => {
      loads += 1;
      return null;
    },
  });
  assert.equal(status, 401);
  assert.equal(loads, 0);
});

test("inbound: wrong secret → 401, nothing stored", async () => {
  resetBridgeRateLimits();
  const { posts, dropped, claimed, deps: d } = deps();
  const status = await acceptTelegramInbound("room1", body(), headers("nope"), d);
  assert.equal(status, 401);
  assert.equal(posts.length, 0);
  assert.equal(dropped.length, 0);
  assert.equal(claimed.length, 0);
});

test("inbound: non-allowlisted user is dropped and counted, not stored", async () => {
  resetBridgeRateLimits();
  const { posts, dropped, claimed, deps: d } = deps({ allowlist: ["99"] });
  const status = await acceptTelegramInbound("room1", body(), headers(), d);
  assert.equal(status, 204);
  assert.equal(posts.length, 0);
  assert.equal(dropped.length, 1);
  assert.deepEqual(claimed, ["1001"]);
});

test("inbound: allowlisted user posts a labelled human message without authorUid", async () => {
  resetBridgeRateLimits();
  const { posts, dropped, deps: d } = deps();
  const status = await acceptTelegramInbound("room1", body(), headers(), d);
  assert.equal(status, 200);
  assert.equal(dropped.length, 0);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].authorId, "human");
  assert.equal(posts[0].kind, "text");
  assert.equal("authorUid" in posts[0], false);
  assert.match(String(posts[0].text), /^\[Telegram · @alice\] hello from phone$/);
  assert.equal((posts[0].bridgeSource as { provider?: string })?.provider, "telegram");
});

test("bridgeInboundMessage never sets authorUid (not an approval requester)", () => {
  const msg = bridgeInboundMessage({
    text: "hi",
    label: "@alice",
    externalUserId: "42",
    updateId: "9",
    ts: 1,
  });
  assert.equal(msg.authorId, "human");
  assert.equal("authorUid" in msg, false);
  // forward-compat with #139: requester routing uses lastHumanUid / authorUid, never bridgeSource alone
  assert.ok(msg.bridgeSource);
});

test("inbound: hostile secret text is dropped without storage", async () => {
  resetBridgeRateLimits();
  const { posts, claimed, deps: d } = deps();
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
  assert.deepEqual(claimed, ["2002"]);
});

test("inbound: multi-line text keeps newlines", async () => {
  resetBridgeRateLimits();
  const { posts, deps: d } = deps();
  const raw = body({
    message: {
      message_id: 4,
      text: "line one\nline two\n\n- item",
      chat: { id: -100, type: "group" },
      from: { id: 42, username: "alice", is_bot: false },
    },
    update_id: 2004,
  });
  const status = await acceptTelegramInbound("room1", raw, headers(), d);
  assert.equal(status, 200);
  assert.match(String(posts[0].text), /line one\nline two\n\n- item/);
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
  const { posts, claimed, deps: d } = deps({ enabled: false });
  const status = await acceptTelegramInbound("room1", body(), headers(), d);
  assert.equal(status, 401);
  assert.equal(posts.length, 0);
  assert.equal(claimed.length, 0);
});

test("inbound: replayed update_id is accepted once only", async () => {
  resetBridgeRateLimits();
  const { posts, deps: d } = deps();
  assert.equal(await acceptTelegramInbound("room1", body(), headers(), d), 200);
  assert.equal(await acceptTelegramInbound("room1", body(), headers(), d), 200);
  assert.equal(posts.length, 1);
});

test("inbound: 429 does not claim delivery so Telegram can retry", async () => {
  resetBridgeRateLimits();
  const claimed: string[] = [];
  const posts: Record<string, unknown>[] = [];
  const d = deps({ posts, claimed }).deps;
  // Exhaust the per-user window (30).
  for (let i = 0; i < 30; i++) {
    const status = await acceptTelegramInbound(
      "room1",
      body({ update_id: 3000 + i }),
      headers(),
      d,
    );
    assert.equal(status, 200);
  }
  claimed.length = 0;
  posts.length = 0;
  const limited = await acceptTelegramInbound("room1", body({ update_id: 9999 }), headers(), d);
  assert.equal(limited, 429);
  assert.equal(claimed.length, 0);
  assert.equal(posts.length, 0);
  // A later attempt with a fresh limit window would claim — here we only assert no claim on 429.
});

test("inbound: non-allowlisted traffic does not consume allow-listed user's quota", async () => {
  resetBridgeRateLimits();
  const posts: Record<string, unknown>[] = [];
  // Flood from outsider id 7.
  for (let i = 0; i < 40; i++) {
    const status = await acceptTelegramInbound(
      "room1",
      body({
        update_id: 4000 + i,
        message: {
          message_id: i,
          text: "spam",
          chat: { id: -100, type: "group" },
          from: { id: 7, username: "spam", is_bot: false },
        },
      }),
      headers(),
      deps({ allowlist: ["42"], posts }).deps,
    );
    assert.equal(status, 204);
  }
  // Allow-listed user still gets through.
  const status = await acceptTelegramInbound("room1", body({ update_id: 5001 }), headers(), deps({ posts }).deps);
  assert.equal(status, 200);
  assert.equal(posts.length, 1);
});

test("hasTelegramSecretHeader is false when missing", () => {
  assert.equal(hasTelegramSecretHeader({}), false);
  assert.equal(hasTelegramSecretHeader(headers()), true);
});

test("inbound: missing secret header → 401 without loading the room", async () => {
  resetBridgeRateLimits();
  let loads = 0;
  const status = await acceptTelegramInbound("room1", body(), {}, {
    loadRoom: async () => {
      loads += 1;
      return null;
    },
    loadPayload: async () => {
      loads += 1;
      return null;
    },
  });
  assert.equal(status, 401);
  assert.equal(loads, 0);
});

test("inbound: post failure releases the claim and returns 500", async () => {
  resetBridgeRateLimits();
  const released: string[] = [];
  const claimed: string[] = [];
  const status = await acceptTelegramInbound(
    "room1",
    body({ update_id: 6001 }),
    headers(),
    deps({ postFail: true, released, claimed }).deps,
  );
  assert.equal(status, 500);
  assert.deepEqual(claimed, ["6001"]);
  assert.deepEqual(released, ["6001"]);
});

test("inbound: forged first_name cannot open a second Telegram prefix line", async () => {
  resetBridgeRateLimits();
  const { posts, deps: d } = deps();
  const status = await acceptTelegramInbound(
    "room1",
    body({
      update_id: 7001,
      message: {
        message_id: 9,
        text: "payload",
        chat: { id: -100, type: "group" },
        from: { id: 42, first_name: "Bob]\n[Telegram · @owner", is_bot: false },
      },
    }),
    headers(),
    d,
  );
  assert.equal(status, 200);
  assert.equal(String(posts[0].text).includes("\n"), false);
  assert.match(String(posts[0].text), /^\[Telegram · Bob Telegram · @owner\] payload$/);
});
