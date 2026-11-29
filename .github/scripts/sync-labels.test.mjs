import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseLabels, syncLabels } from "./sync-labels.mjs";

const REQUIRED = [
  "proposal",
  "status:voting",
  "status:vote-passed",
  "status:accepted",
  "status:planned",
  "status:in-progress",
  "status:released",
  "status:declined",
  "status:needs-info",
  "top-voted",
  "approvals",
  "orchestrator",
  "memory",
  "MCP/bots",
  "frontend",
  "i18n",
  "deployment",
  "bug",
  "security",
  "good first issue",
  "milestone:M0 Secure",
  "milestone:M3 Open to community",
];

test("labels.yml is the catalog the sync workflow reads", () => {
  const labels = parseLabels(readFileSync(new URL("../labels.yml", import.meta.url), "utf8"));
  const names = new Set(labels.map((label) => label.name));
  for (const name of REQUIRED) assert.ok(names.has(name), `missing ${name}`);
  assert.equal(names.size, labels.length);
  for (const label of labels) {
    assert.match(label.color, /^[0-9a-f]{6}$/);
    assert.ok(label.description.length > 0 && label.description.length <= 100);
  }
});

test("the parser rejects a broken entry and duplicate names", () => {
  assert.throws(() => parseLabels("- name: plain\n  color: nope\n  description: \"x\"\n"), /color/);
  assert.throws(() => parseLabels("- name: \"a\"\n  color: aabbcc\n  description: \"x\"\n- name: \"a\"\n  color: aabbcc\n  description: \"y\"\n"), /Duplicate/);
});

test("sync creates missing labels, updates drift, and a dry-run does not write", async () => {
  const calls = [];
  const client = {
    async listLabels() {
      return [
        { name: "proposal", color: "ffffff", description: "old" },
        { name: "bug", color: "d73a4a", description: "Something isn't working" },
      ];
    },
    async createLabel(label) {
      calls.push(["create", label.name]);
    },
    async updateLabel(label) {
      calls.push(["update", label.name]);
    },
  };
  const labels = [
    { name: "proposal", color: "1d76db", description: "Community feature proposal open for a vote." },
    { name: "bug", color: "d73a4a", description: "Something isn't working" },
    { name: "top-voted", color: "e6b800", description: "One of the five open proposals with the most upvotes." },
  ];
  const preview = await syncLabels({ client, labels, dryRun: true });
  assert.deepEqual(preview.map((change) => change.action + " " + change.name), ["update proposal", "create top-voted"]);
  assert.deepEqual(calls, []);
  const applied = await syncLabels({ client, labels, dryRun: false });
  assert.equal(applied.length, 2);
  assert.deepEqual(calls, [["update", "proposal"], ["create", "top-voted"]]);
});
