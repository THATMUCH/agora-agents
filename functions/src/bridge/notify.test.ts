import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPendingNotice } from "./notify.js";

test("formatPendingNotice warns that terminal commands cannot be approved from Telegram", () => {
  const text = formatPendingNotice(
    {
      kind: "approval",
      roomId: "r1",
      agentName: "Atlas",
      title: "Run tests",
      summary: "npm test",
      actionKind: "command",
      expiresAt: 60_000,
    },
    "Demo",
    0,
  );
  assert.match(text, /desktop panel/i);
  assert.match(text, /not from Telegram/i);
  assert.ok(!text.includes("botToken"));
});

test("formatPendingNotice for questions stays short and room-scoped", () => {
  const text = formatPendingNotice(
    {
      kind: "question",
      roomId: "r1",
      agentName: "Atlas",
      title: "Ship Thursday?",
      expiresAt: 300_000,
    },
    "Launch",
    0,
  );
  assert.match(text, /Launch/);
  assert.match(text, /Question/);
  assert.match(text, /Ship Thursday/);
});
