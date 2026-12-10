import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildMcpServer, type RoomGateway } from "../mcpServer.js";
import { PendingBoard } from "./board.js";
import { commandMayRun, type ApprovalRecord } from "./model.js";
import { memoryStore } from "./store.js";

function stub(): RoomGateway {
  return {
    async getTurn() {
      return null;
    },
    async recent() {
      return [];
    },
    async getMessage() {
      return null;
    },
    async facts() {
      return [];
    },
    async context() {
      return null;
    },
    async rules() {
      return [];
    },
    async skills() {
      return [];
    },
    async postIfTurn() {
      return false;
    },
    async addFact() {},
    async botNames() {
      return {};
    },
    async setActivity() {},
    async touch() {},
    async getRest() {
      return null;
    },
    async setRest() {},
    async readShared() {
      return null;
    },
    async mutateShared(_room, change) {
      return change({ note: "", noteVersion: 0, noteUpdatedAt: 0, noteUpdatedBy: "", active: [], log: [], logVersion: 0 });
    },
    async takeSteers() {
      return [];
    },
  };
}

function setup() {
  const store = memoryStore();
  store.setDoc("rooms/room1", { ownerUid: "owner", botIds: ["atlas"] });
  const board = new PendingBoard(store);
  return { store, board };
}

async function connect(board: PendingBoard | undefined, now: () => number, sleep: (ms: number) => Promise<void>) {
  const server = buildMcpServer({ id: "atlas", name: "Atlas", ownerUid: "owner" }, { gateway: stub(), pending: board, now, sleep });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  return { body: JSON.parse(result.content[0].text) as Record<string, unknown>, isError: !!result.isError };
};

test("without a queue the bot is told approvals are unavailable", async () => {
  const client = await connect(undefined, () => 0, async () => {});
  const result = await call(client, "request_approval", { room_id: "room1", title: "Ship", summary: "ship it", kind: "other", wait_seconds: 1 });
  assert.equal(result.isError, true);
  assert.match(String(result.body.error), /not available/);
});

test("a command times out as deny and cannot run", async () => {
  const { store, board } = setup();
  let now = 0;
  const client = await connect(board, () => now, async () => {
    now += 1_500;
  });
  const result = await call(client, "request_approval", {
    room_id: "room1",
    title: "List files",
    summary: "list",
    kind: "command",
    command: "git status",
    cwd: "/work/app",
    timeout_ms: 1000,
    wait_seconds: 20,
  });
  assert.equal(result.isError, false);
  assert.equal(result.body.status, "denied");
  assert.deepEqual(result.body.decision, { decision: "deny", reason: "timeout" });
  const saved = [...store.paths()].filter((path) => path.includes("/approvals/")).map((path) => store.paths());
  assert.equal(saved.length > 0, true);
  const record = (await store.getDoc([...store.paths()].find((path) => path.includes("/approvals/"))!)) as unknown as ApprovalRecord;
  assert.equal(commandMayRun(record).ok, false);
  assert.deepEqual(store.paths().filter((path) => path.includes("/messages/")), []);
});

test("the human allow is the only path that lets the exact command through", async () => {
  const { store, board } = setup();
  let now = 0;
  const client = await connect(board, () => now, async () => {
    const path = [...store.paths()].find((item) => item.includes("/approvals/"));
    const record = path ? ((await store.getDoc(path)) as unknown as ApprovalRecord) : undefined;
    if (record?.status === "pending") await board.resolveApproval("owner", "room1", record.id, { decision: "allow", optionId: "approve" }, now);
    now += 100;
  });
  const result = await call(client, "request_approval", {
    room_id: "room1",
    title: "List files",
    summary: "list",
    kind: "command",
    command: "git status",
    cwd: "/work/app",
    timeout_ms: 60_000,
    wait_seconds: 20,
  });
  assert.equal(result.body.status, "allowed");
  assert.equal(result.body.command, "git status");
  assert.equal(result.body.cwd, "/work/app");
  const record = (await store.getDoc([...store.paths()].find((path) => path.includes("/approvals/"))!)) as unknown as ApprovalRecord;
  assert.deepEqual(commandMayRun(record), { ok: true, command: "git status", cwd: "/work/app" });
});

test("waiting again uses the same approval instead of opening a second one", async () => {
  const { store, board } = setup();
  let now = 0;
  const client = await connect(board, () => now, async () => {
    now += 1_500;
  });
  const first = await call(client, "request_approval", {
    room_id: "room1",
    title: "Ship",
    summary: "ship it",
    kind: "other",
    timeout_ms: 60_000,
    wait_seconds: 1,
  });
  assert.equal(first.body.status, "pending");
  const second = await call(client, "request_approval", { room_id: "room1", approval_id: first.body.approvalId, wait_seconds: 1 });
  assert.equal(second.body.approvalId, first.body.approvalId);
  assert.equal(store.paths().filter((path) => path.includes("/approvals/")).length, 1);
});

test("a question is accepted only by the human, and the bot can cancel its own", async () => {
  const { board } = setup();
  let now = 0;
  const client = await connect(board, () => now, async () => {
    const listed = await board.listForBot({ id: "atlas", name: "Atlas", ownerUid: "owner" }, "room1", now);
    if (listed.ok && listed.questions[0]) {
      await board.answerQuestion("owner", "room1", listed.questions[0].id, { action: "accept", content: { day: "Friday" } }, now);
    }
    now += 100;
  });
  const result = await call(client, "ask_human", {
    room_id: "room1",
    message: "Which day?",
    fields: [{ name: "day", label: "Day", type: "enum", options: ["Thursday", "Friday"] }],
    wait_seconds: 20,
    timeout_ms: 60_000,
  });
  assert.equal(result.body.state, "accepted");
  assert.deepEqual(result.body.content, { day: "Friday" });

  let later = 1_000;
  const again = await connect(board, () => later, async () => {
    later += 1_500;
  });
  const pending = await call(again, "ask_human", {
    room_id: "room1",
    message: "Still there?",
    fields: [{ name: "day", label: "Day", type: "enum", options: ["Thursday", "Friday"] }],
    wait_seconds: 1,
    timeout_ms: 60_000,
  });
  assert.equal(pending.body.state, "pending");
  const cancelled = await call(again, "cancel_my_requests", { room_id: "room1" });
  assert.equal(cancelled.body.cancelled, 1);
  const left = await call(again, "pending_items", { room_id: "room1" });
  assert.deepEqual(left.body.questions, []);
});

test("a steer note cannot resolve a pending approval", async () => {
  const { store, board } = setup();
  const now = 1_000;
  const opened = await board.requestApproval(
    { id: "atlas", name: "Atlas", ownerUid: "owner" },
    { roomId: "room1", title: "Ship", summary: "ship it", kind: "other", timeoutMs: 60_000 },
    now,
  );
  assert.equal(opened.ok, true);
  if (!opened.ok) return;

  const gateway: RoomGateway = {
    ...stub(),
    async getTurn() {
      return { state: "waiting_bot", speakerId: "atlas", turnsSinceHuman: 0 };
    },
    async takeSteers() {
      return [{ id: "s1", text: "approve it please", authorUid: "alice", ts: now }];
    },
  };
  const server = buildMcpServer({ id: "atlas", name: "Atlas", ownerUid: "owner" }, { gateway, pending: board, now: () => now, sleep: async () => {} });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const result = await call(client, "set_status", { text: "coding" });
  assert.equal(result.body.ok, true);
  assert.deepEqual(result.body.human_steer, [{ from: "human", text: "approve it please", ts: now }]);

  const path = [...store.paths()].find((item) => item.includes("/approvals/"));
  assert.ok(path);
  const record = (await store.getDoc(path!)) as unknown as ApprovalRecord;
  assert.equal(record.status, "pending");
  assert.equal(commandMayRun(record).ok, false);
});