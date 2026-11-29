import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { nextLink, createGitHub } from "./github-api.mjs";
import {
  applyPlan,
  closedBody,
  countVotes,
  formatPlan,
  isExpired,
  meetsThreshold,
  passedBody,
  planActions,
  run,
  votingStartedAt,
} from "./proposal-votes.mjs";
import { MARKER_CLOSED, MARKER_PASSED, VOTE_RULES } from "./vote-rules.mjs";

const NOW = new Date("2026-06-15T00:00:00.000Z");

function daysAgo(days, extraMs = 0) {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000 - extraMs).toISOString();
}

function reactionsFrom(spec) {
  return spec.map((entry) => ({
    user: { login: entry.login },
    content: entry.content,
    created_at: entry.at,
  }));
}

function issue(number, { createdDays = 1, labeledDays = createdDays, up = 0, down = 0, labels = ["proposal", "status:voting"], title = `Proposal ${number}` } = {}) {
  const createdAt = daysAgo(createdDays);
  const reactions = [];
  for (let index = 0; index < up; index += 1) {
    reactions.push({ user: { login: `up-${number}-${index}` }, content: "+1", created_at: createdAt });
  }
  for (let index = 0; index < down; index += 1) {
    reactions.push({ user: { login: `down-${number}-${index}` }, content: "-1", created_at: createdAt });
  }
  return {
    number,
    title,
    createdAt,
    labels,
    reactions,
    events: [{ event: "labeled", created_at: daysAgo(labeledDays), label: { name: "status:voting" } }],
  };
}

test("counts one vote per account and ignores other reactions", () => {
  const tally = countVotes([
    { user: { login: "Ada" }, content: "+1", created_at: "2026-06-01T00:00:00Z" },
    { user: { login: "ada" }, content: "+1", created_at: "2026-06-02T00:00:00Z" },
    { user: { login: "bea" }, content: "laugh", created_at: "2026-06-02T00:00:00Z" },
    { user: { login: "bea" }, content: "heart", created_at: "2026-06-02T00:00:00Z" },
    { user: null, content: "+1", created_at: "2026-06-02T00:00:00Z" },
    { user: { login: "cy" }, content: "-1", created_at: "2026-06-02T00:00:00Z" },
  ]);
  assert.deepEqual(tally, { up: 1, down: 1 });
});

test("a later opposite reaction replaces the earlier vote", () => {
  const down = countVotes(reactionsFrom([
    { login: "ada", content: "+1", at: "2026-06-01T00:00:00Z" },
    { login: "ada", content: "-1", at: "2026-06-02T00:00:00Z" },
  ]));
  assert.deepEqual(down, { up: 0, down: 1 });

  const up = countVotes(reactionsFrom([
    { login: "ada", content: "-1", at: "2026-06-01T00:00:00Z" },
    { login: "ada", content: "+1", at: "2026-06-02T00:00:00Z" },
  ]));
  assert.deepEqual(up, { up: 1, down: 0 });

  const tie = countVotes(reactionsFrom([
    { login: "ada", content: "-1", at: "2026-06-01T00:00:00Z" },
    { login: "ada", content: "+1", at: "2026-06-01T00:00:00Z" },
  ]));
  assert.deepEqual(tie, { up: 1, down: 0 });
});

test("threshold is at least 10 upvotes and three times the downvotes", () => {
  assert.equal(meetsThreshold(10, 0), true);
  assert.equal(meetsThreshold(10, 3), true);
  assert.equal(meetsThreshold(10, 4), false);
  assert.equal(meetsThreshold(9, 0), false);
  assert.equal(meetsThreshold(12, 4), true);
  assert.equal(meetsThreshold(11, 4), false);
});

test("the vote window starts at the latest status:voting label, otherwise at creation", () => {
  const created = "2026-01-01T00:00:00Z";
  const fromLabel = votingStartedAt(created, [
    { event: "labeled", created_at: "2026-02-01T00:00:00Z", label: { name: "status:voting" } },
    { event: "unlabeled", created_at: "2026-03-01T00:00:00Z", label: { name: "status:voting" } },
    { event: "labeled", created_at: "2026-04-01T00:00:00Z", label: { name: "bug" } },
    { event: "labeled", created_at: "2026-05-01T00:00:00Z", label: { name: "status:voting" } },
  ]);
  assert.deepEqual(fromLabel, { at: "2026-05-01T00:00:00Z", source: "label" });
  assert.deepEqual(votingStartedAt(created, []), { at: created, source: "created" });
  assert.equal(isExpired(daysAgo(30), NOW), true);
  assert.equal(isExpired(daysAgo(30, -1), NOW), false);
  assert.equal(isExpired(daysAgo(29), NOW), false);
});

test("a passing tally wins over an expired window, and top-voted is the five highest", () => {
  const votingIssues = [
    issue(1, { up: 10, createdDays: 40, title: "Passes late" }),
    issue(2, { up: 9, createdDays: 31, title: "Expires" }),
    issue(3, { up: 8, down: 1, createdDays: 40, labeledDays: 2, title: "Recent label" }),
    issue(4, { up: 4, down: 0, title: "Four" }),
    issue(5, { up: 4, down: 1, title: "Four with a downvote" }),
    issue(6, { up: 3, title: "Three" }),
    issue(7, { up: 2, title: "Two" }),
    issue(8, { up: 1, title: "One" }),
    issue(9, { up: 1, title: "Also one" }),
    issue(10, { up: 0, down: 2, title: "No upvotes" }),
  ];
  const plan = planActions({
    votingIssues,
    topVotedIssues: [{ number: 8 }, { number: 9 }, { number: 50 }],
    closedVotingIssues: [{ number: 40 }, { number: 40 }],
    now: NOW,
  });

  assert.deepEqual(plan.pass.map((item) => item.number), [1]);
  assert.deepEqual(plan.close.map((item) => item.number), [2]);
  assert.equal(plan.still.find((item) => item.number === 3).startedFrom, "label");
  assert.deepEqual(plan.top.map((item) => item.number), [3, 4, 5, 6, 7]);
  assert.deepEqual(plan.removeTop, [8, 9, 50]);
  assert.deepEqual(plan.stripClosed, [40]);
  assert.equal(plan.top.some((item) => item.number === 10), false);
});

test("duplicate issues are counted once", () => {
  const first = issue(4, { up: 3 });
  const plan = planActions({ votingIssues: [first, first], now: NOW });
  assert.equal(plan.still.length, 1);
});

test("apply adds vote-passed before removing the voting label, and does not repeat a comment", async () => {
  const item = { number: 7, title: "Ready", up: 10, down: 1, startedAt: daysAgo(2), startedFrom: "label" };
  const calls = [];
  const comments = [];
  const client = {
    async getIssue() {
      return { state: "open", labels: ["proposal", "status:voting", "top-voted"] };
    },
    async addLabels(number, labels) {
      calls.push(["add", number, labels.join(",")]);
    },
    async removeLabel(number, label) {
      calls.push(["remove", number, label]);
    },
    async listComments() {
      return comments.map((body) => ({ body }));
    },
    async createComment(_number, body) {
      comments.push(body);
      calls.push(["comment", body.includes(MARKER_PASSED)]);
    },
    async closeNotPlanned() {
      throw new Error("should not close a passing proposal");
    },
  };
  const plan = { pass: [item], close: [], top: [], removeTop: [7], stripClosed: [] };
  const errors = await applyPlan(client, plan, VOTE_RULES, "https://example.test/GOVERNANCE.md");
  assert.deepEqual(errors, []);
  assert.deepEqual(calls.map((call) => call[0]), ["add", "comment", "remove", "remove"]);
  assert.equal(calls[0][2], "status:vote-passed");
  assert.equal(calls[2][2], "status:voting");
  assert.ok(comments[0].startsWith(MARKER_PASSED));

  const again = await applyPlan(client, plan, VOTE_RULES, "https://example.test/GOVERNANCE.md");
  assert.deepEqual(again, []);
  assert.equal(comments.length, 1);
});

test("apply closes an expired proposal as not planned and skips one a maintainer already unlabelled", async () => {
  const calls = [];
  const client = {
    async getIssue(number) {
      if (number === 2) return { state: "open", labels: ["proposal", "status:voting"] };
      return { state: "open", labels: ["proposal"] };
    },
    async addLabels() {
      throw new Error("no label adds expected");
    },
    async removeLabel(number, label) {
      calls.push(["remove", number, label]);
    },
    async listComments() {
      return [];
    },
    async createComment(number, body) {
      calls.push(["comment", number, body.includes(MARKER_CLOSED)]);
    },
    async closeNotPlanned(number) {
      calls.push(["close", number]);
    },
  };
  const plan = {
    pass: [],
    close: [
      { number: 2, title: "Old", up: 1, down: 0, startedAt: daysAgo(40), startedFrom: "created" },
      { number: 3, title: "Edited", up: 1, down: 0, startedAt: daysAgo(40), startedFrom: "label" },
    ],
    top: [],
    removeTop: [],
    stripClosed: [9],
  };
  const errors = await applyPlan(client, plan, VOTE_RULES, "https://example.test/GOVERNANCE.md");
  assert.deepEqual(errors, []);
  assert.deepEqual(calls, [
    ["remove", 9, "status:voting"],
    ["remove", 9, "top-voted"],
    ["comment", 2, true],
    ["close", 2],
    ["remove", 2, "status:voting"],
    ["remove", 2, "top-voted"],
  ]);
  const body = closedBody(plan.close[0], VOTE_RULES, "https://example.test/GOVERNANCE.md");
  assert.match(body, /when the issue was opened/);
  assert.match(passedBody({ up: 10, down: 0 }, VOTE_RULES, "https://example.test/GOVERNANCE.md"), /10 👍 and 0 👎/);
});

test("a mutation error is reported and the remaining issues are still processed", async () => {
  const seen = [];
  const client = {
    async getIssue(number) {
      return { state: "open", labels: ["proposal", "status:voting"] };
    },
    async addLabels(number, labels) {
      seen.push(number);
      if (labels.includes("status:vote-passed")) throw new Error("label api down");
    },
    async removeLabel() {},
    async listComments() {
      return [];
    },
    async createComment() {},
    async closeNotPlanned() {},
  };
  const row = (number) => ({ number, title: "T", up: 10, down: 0, startedAt: daysAgo(1), startedFrom: "label" });
  const errors = await applyPlan(client, {
    pass: [row(1), row(2)],
    close: [],
    top: [],
    removeTop: [],
    stripClosed: [],
  }, VOTE_RULES, "https://example.test/GOVERNANCE.md");
  assert.deepEqual(seen, [1, 2]);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /#1 vote-passed: label api down/);
});

test("dry-run reads the tally and does not write", async () => {
  const writes = [];
  const sample = issue(4, { up: 2, title: "Still open" });
  const client = {
    async listVotingIssues() {
      return [sample];
    },
    async listReactions() {
      return sample.reactions;
    },
    async listEvents() {
      return sample.events;
    },
    async listTopVotedIssues() {
      return [];
    },
    async listClosedVotingIssues() {
      return [];
    },
    async addLabels() {
      writes.push("add");
    },
    async removeLabel() {
      writes.push("remove");
    },
    async createComment() {
      writes.push("comment");
    },
    async closeNotPlanned() {
      writes.push("close");
    },
  };
  const lines = [];
  const plan = await run({ client, now: NOW, dryRun: true, governanceUrl: "https://example.test/G", log: (line) => lines.push(line) });
  assert.equal(plan.still.length, 1);
  assert.deepEqual(writes, []);
  assert.match(lines.join("\n"), /dry-run/);
  assert.match(formatPlan(plan, true), /Still voting: 1/);
});

test("the fixture CLI prints a dry-run and does not need a token", () => {
  const result = spawnSync(process.execPath, [
    ".github/scripts/proposal-votes.mjs",
    "--fixture",
    ".github/scripts/fixtures/sample.json",
  ], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_NAME: "pull_request" },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /dry-run/);
  assert.match(result.stdout, /#1 Room templates/);
  assert.match(result.stdout, /#2 Old idea/);
  assert.doesNotMatch(result.stdout, /GITHUB_TOKEN/);
});

test("GOVERNANCE.md states the same numbers the workflow uses", () => {
  const text = readFileSync(new URL("../../GOVERNANCE.md", import.meta.url), "utf8");
  assert.match(text, new RegExp(`at least \\*\\*${VOTE_RULES.upThreshold}\\*\\*`));
  assert.match(text, new RegExp(`at least ${VOTE_RULES.downvoteFactor} times`));
  assert.match(text, new RegExp(`${VOTE_RULES.windowDays} days`));
  assert.match(text, /within 7 days/i);
  assert.match(text, /`top-voted`/);
  assert.match(text, /One vote per GitHub account/);
  assert.match(text, /sort:reactions-\+1-desc/);
});

test("next link header parsing", () => {
  assert.equal(nextLink(null), null);
  assert.equal(
    nextLink('<https://api.github.com/issues?page=2>; rel="next", <https://api.github.com/issues?page=4>; rel="last"'),
    "https://api.github.com/issues?page=2",
  );
});

test("the API client retries a failed read, does not retry a write, and keeps the token out of errors", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(options.method);
    if (options.method === "POST") {
      return fakeResponse({ status: 500, body: "write failed" });
    }
    if (calls.filter((method) => method === "GET").length === 1) {
      return fakeResponse({ status: 500, body: "try again" });
    }
    return fakeResponse({
      json: [{ number: 1, title: "One", state: "open", created_at: "2026-06-01T00:00:00Z", labels: [{ name: "proposal" }] }],
      headers: { link: '<https://api.github.com/repos/THATMUCH/agora-agents/issues?page=2>; rel="next"' },
    });
  };
  let fetches = 0;
  const paginated = async (url) => {
    fetches += 1;
    if (String(url).includes("page=2")) {
      return fakeResponse({ json: [{ number: 2, title: "PR", pull_request: {}, labels: [], state: "open", created_at: "2026-06-01T00:00:00Z" }] });
    }
    return fetchImpl(url, { method: "GET" });
  };
  const client = createGitHub({
    token: "super-secret",
    repository: "THATMUCH/agora-agents",
    fetchImpl: paginated,
    sleep: async () => {},
  });
  const issues = await client.listVotingIssues();
  assert.deepEqual(issues.map((item) => item.number), [1]);
  assert.ok(calls.includes("GET"));

  const writing = createGitHub({
    token: "super-secret",
    repository: "THATMUCH/agora-agents",
    fetchImpl,
    sleep: async () => {},
  });
  await assert.rejects(() => writing.addLabels(1, ["proposal"]), (error) => {
    assert.equal(error.message.includes("super-secret"), false);
    assert.match(error.message, /write failed/);
    return true;
  });
  assert.equal(calls.filter((method) => method === "POST").length, 1);
});

function fakeResponse({ status = 200, body = "", json, headers = {} }) {
  const text = json === undefined ? body : JSON.stringify(json);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    text: async () => text,
  };
}
