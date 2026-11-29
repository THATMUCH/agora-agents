import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { MARKER_CLOSED, MARKER_PASSED, VOTE_RULES } from "./vote-rules.mjs";
import { createGitHub } from "./github-api.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

export function countVotes(reactions) {
  const byUser = new Map();
  for (const reaction of reactions || []) {
    if (reaction.content !== "+1" && reaction.content !== "-1") continue;
    const login = reaction.user?.login;
    if (!login) continue;
    const at = Date.parse(reaction.created_at);
    if (Number.isNaN(at)) continue;
    const key = login.toLowerCase();
    const current = byUser.get(key) ?? {};
    if (reaction.content === "+1") {
      if (current.upAt === undefined || at > current.upAt) current.upAt = at;
    } else if (current.downAt === undefined || at > current.downAt) {
      current.downAt = at;
    }
    byUser.set(key, current);
  }

  let up = 0;
  let down = 0;
  for (const vote of byUser.values()) {
    if (vote.upAt !== undefined && vote.downAt !== undefined) {
      if (vote.upAt >= vote.downAt) up += 1;
      else down += 1;
    } else if (vote.upAt !== undefined) up += 1;
    else if (vote.downAt !== undefined) down += 1;
  }
  return { up, down };
}

export function meetsThreshold(up, down, rules = VOTE_RULES) {
  return up >= rules.upThreshold && up >= rules.downvoteFactor * down;
}

export function votingStartedAt(createdAt, events, votingLabel = VOTE_RULES.votingLabel) {
  let latestMs = Number.NaN;
  let latest = null;
  for (const event of events || []) {
    if (event.event !== "labeled" || event.label?.name !== votingLabel) continue;
    const ms = Date.parse(event.created_at);
    if (Number.isNaN(ms)) continue;
    if (Number.isNaN(latestMs) || ms > latestMs) {
      latestMs = ms;
      latest = event.created_at;
    }
  }
  if (latest) return { at: latest, source: "label" };
  return { at: createdAt, source: "created" };
}

export function isExpired(startedAt, now, windowDays = VOTE_RULES.windowDays) {
  const start = Date.parse(startedAt);
  if (Number.isNaN(start)) throw new Error(`Invalid vote start date '${startedAt}'`);
  return now.getTime() >= start + windowDays * DAY_MS;
}

function compareRank(a, b) {
  if (b.up !== a.up) return b.up - a.up;
  if (a.down !== b.down) return a.down - b.down;
  return a.number - b.number;
}

export function planActions({
  votingIssues,
  topVotedIssues = [],
  closedVotingIssues = [],
  now,
  rules = VOTE_RULES,
}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("planActions requires a valid Date for now");
  }
  const pass = [];
  const close = [];
  const still = [];
  const seen = new Set();

  for (const issue of votingIssues || []) {
    if (seen.has(issue.number)) continue;
    seen.add(issue.number);
    const tally = countVotes(issue.reactions);
    const started = votingStartedAt(issue.createdAt, issue.events, rules.votingLabel);
    const expired = isExpired(started.at, now, rules.windowDays);
    const row = {
      number: issue.number,
      title: issue.title || "",
      up: tally.up,
      down: tally.down,
      startedAt: started.at,
      startedFrom: started.source,
      labels: issue.labels || [],
    };
    if (meetsThreshold(tally.up, tally.down, rules)) pass.push(row);
    else if (expired) close.push(row);
    else still.push(row);
  }

  pass.sort((a, b) => a.number - b.number);
  close.sort((a, b) => a.number - b.number);

  const ranked = still.filter((issue) => issue.up >= 1).sort(compareRank);
  const top = ranked.slice(0, rules.topN);
  const topNumbers = new Set(top.map((issue) => issue.number));
  const removeTop = [];
  const seenTop = new Set();
  for (const issue of topVotedIssues) {
    if (topNumbers.has(issue.number) || seenTop.has(issue.number)) continue;
    seenTop.add(issue.number);
    removeTop.push(issue.number);
  }
  removeTop.sort((a, b) => a - b);

  const stripClosed = [];
  const seenClosed = new Set();
  for (const issue of closedVotingIssues) {
    if (seenClosed.has(issue.number)) continue;
    seenClosed.add(issue.number);
    stripClosed.push(issue.number);
  }
  stripClosed.sort((a, b) => a - b);

  return { pass, close, still, top, removeTop, stripClosed };
}

function day(iso) {
  return String(iso).slice(0, 10);
}

export function passedBody(item, rules, governanceUrl) {
  return [
    MARKER_PASSED,
    "",
    `This proposal reached the vote threshold: ${item.up} 👍 and ${item.down} 👎.`,
    "",
    `The bar is at least ${rules.upThreshold} 👍, and at least ${rules.downvoteFactor} times as many 👍 as 👎. The label \`${rules.passedLabel}\` is now on this issue.`,
    "",
    `Maintainers will accept it and add a milestone, decline it with a reason, or ask for more information within 7 days. A passing vote raises this proposal's priority. The maintainers still choose whether to build it. Rules: ${governanceUrl}`,
    "",
  ].join("\n");
}

export function closedBody(item, rules, governanceUrl) {
  const source = item.startedFrom === "label"
    ? `when \`${rules.votingLabel}\` was applied`
    : "when the issue was opened, because the label time was not available";
  return [
    MARKER_CLOSED,
    "",
    `This proposal was open for votes for ${rules.windowDays} days without reaching the threshold (${item.up} 👍, ${item.down} 👎).`,
    "",
    `The ${rules.windowDays} days started on ${day(item.startedAt)}, ${source}. The bar is at least ${rules.upThreshold} 👍, and at least ${rules.downvoteFactor} times as many 👍 as 👎. Closing it as not planned.`,
    "",
    `Anyone can reopen it with new information. Reopening alone does not start a new vote. A maintainer removes \`${rules.votingLabel}\` and applies it again, which starts a new ${rules.windowDays}-day window. Rules: ${governanceUrl}`,
    "",
  ].join("\n");
}

export function formatPlan(plan, dryRun) {
  const verb = dryRun ? "Would" : "Will";
  const lines = [`Proposal votes (${dryRun ? "dry-run" : "apply"})`, ""];
  lines.push(`${verb} mark as vote-passed: ${plan.pass.length === 0 ? "none" : ""}`.trimEnd());
  for (const item of plan.pass) lines.push(`- #${item.number} ${item.title} (${item.up} up, ${item.down} down)`);
  lines.push(`${verb} close as not planned: ${plan.close.length === 0 ? "none" : ""}`.trimEnd());
  for (const item of plan.close) lines.push(`- #${item.number} ${item.title} (${item.up} up, ${item.down} down, from ${item.startedFrom} ${day(item.startedAt)})`);
  lines.push(`Still voting: ${plan.still.length}`);
  lines.push(`${verb} label top-voted: ${plan.top.length === 0 ? "none" : plan.top.map((item) => `#${item.number}`).join(", ")}`);
  lines.push(`${verb} remove top-voted: ${plan.removeTop.length === 0 ? "none" : plan.removeTop.map((number) => `#${number}`).join(", ")}`);
  lines.push(`${verb} clear status:voting on closed issues: ${plan.stripClosed.length === 0 ? "none" : plan.stripClosed.map((number) => `#${number}`).join(", ")}`);
  return lines.join("\n");
}

export function summaryMarkdown(plan, dryRun, repository) {
  const lines = [
    "### Proposal votes",
    "",
    dryRun ? "Dry run. No issue was changed." : "Applied.",
    "",
  ];
  const link = (number) => `[#${number}](https://github.com/${repository}/issues/${number})`;
  lines.push("**Vote passed**");
  lines.push(plan.pass.length === 0 ? "None." : plan.pass.map((item) => `- ${link(item.number)} ${item.title} (${item.up} 👍, ${item.down} 👎)`).join("\n"));
  lines.push("");
  lines.push("**Close as not planned**");
  lines.push(plan.close.length === 0 ? "None." : plan.close.map((item) => `- ${link(item.number)} ${item.title} (${item.up} 👍, ${item.down} 👎)`).join("\n"));
  lines.push("");
  lines.push("**Top voted**");
  if (plan.top.length === 0) lines.push("None.");
  else plan.top.forEach((item, index) => lines.push(`${index + 1}. ${link(item.number)} ${item.title} (${item.up} 👍, ${item.down} 👎)`));
  lines.push("");
  lines.push(`Still in vote: ${plan.still.length}. Remove \`top-voted\` from ${plan.removeTop.length === 0 ? "nowhere" : plan.removeTop.map((number) => link(number)).join(", ")}.`);
  return lines.join("\n");
}

async function commentOnce(client, number, marker, body) {
  const comments = await client.listComments(number);
  if (comments.some((comment) => String(comment.body || "").includes(marker))) return false;
  await client.createComment(number, body);
  return true;
}

async function hasVotingLabel(client, number, rules) {
  const issue = await client.getIssue(number);
  if (!issue || issue.state !== "open") return null;
  if (!issue.labels.includes(rules.proposalLabel) || !issue.labels.includes(rules.votingLabel)) return null;
  return issue;
}

export async function applyPlan(client, plan, rules, governanceUrl) {
  const errors = [];

  for (const number of plan.stripClosed) {
    try {
      await client.removeLabel(number, rules.votingLabel);
      await client.removeLabel(number, rules.topLabel);
    } catch (error) {
      errors.push(`#${number} clear closed vote: ${error.message}`);
    }
  }

  for (const item of plan.pass) {
    try {
      const issue = await hasVotingLabel(client, item.number, rules);
      if (!issue) continue;
      await client.addLabels(item.number, [rules.passedLabel]);
      await commentOnce(client, item.number, MARKER_PASSED, passedBody(item, rules, governanceUrl));
      await client.removeLabel(item.number, rules.votingLabel);
      if (issue.labels.includes(rules.topLabel)) await client.removeLabel(item.number, rules.topLabel);
    } catch (error) {
      errors.push(`#${item.number} vote-passed: ${error.message}`);
    }
  }

  for (const item of plan.close) {
    try {
      const issue = await hasVotingLabel(client, item.number, rules);
      if (!issue) continue;
      await commentOnce(client, item.number, MARKER_CLOSED, closedBody(item, rules, governanceUrl));
      await client.closeNotPlanned(item.number);
      await client.removeLabel(item.number, rules.votingLabel);
      await client.removeLabel(item.number, rules.topLabel);
    } catch (error) {
      errors.push(`#${item.number} not planned: ${error.message}`);
    }
  }

  const handled = new Set([...plan.pass.map((item) => item.number), ...plan.close.map((item) => item.number), ...plan.stripClosed]);
  for (const number of plan.removeTop) {
    if (handled.has(number)) continue;
    try {
      await client.removeLabel(number, rules.topLabel);
    } catch (error) {
      errors.push(`#${number} remove top-voted: ${error.message}`);
    }
  }

  for (const item of plan.top) {
    try {
      const issue = await hasVotingLabel(client, item.number, rules);
      if (!issue) continue;
      if (!issue.labels.includes(rules.topLabel)) await client.addLabels(item.number, [rules.topLabel]);
    } catch (error) {
      errors.push(`#${item.number} top-voted: ${error.message}`);
    }
  }

  return errors;
}

export async function run({ client, now = new Date(), rules = VOTE_RULES, dryRun = false, governanceUrl, log = console.log }) {
  const votingListed = await client.listVotingIssues();
  const votingIssues = [];
  for (const issue of votingListed) {
    votingIssues.push({
      ...issue,
      reactions: await client.listReactions(issue.number),
      events: await client.listEvents(issue.number),
    });
  }
  const plan = planActions({
    votingIssues,
    topVotedIssues: await client.listTopVotedIssues(),
    closedVotingIssues: await client.listClosedVotingIssues(),
    now,
    rules,
  });
  log(formatPlan(plan, dryRun));
  if (!dryRun) {
    const errors = await applyPlan(client, plan, rules, governanceUrl);
    if (errors.length > 0) {
      const failure = new Error(errors.join("\n"));
      failure.plan = plan;
      throw failure;
    }
  }
  return plan;
}

function governanceUrlFor(repository) {
  return `https://github.com/${repository}/blob/main/GOVERNANCE.md`;
}

function flagValue(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  return argv[index + 1];
}

function printHelp() {
  console.log(`Usage: node .github/scripts/proposal-votes.mjs [--dry-run] [--repo owner/name] [--fixture file]

Reads open issues labelled proposal and status:voting, then:
- labels status:vote-passed when the threshold is met
- closes expired proposals as not planned
- keeps top-voted on the five highest 👍 totals

--dry-run   Print the plan and do not change issues. DRY_RUN=1 does the same.
--fixture   Use a JSON planActions payload instead of the API (implies dry-run).
--repo      GitHub repository. Defaults to GITHUB_REPOSITORY.
`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    return;
  }

  const fixture = flagValue(argv, "--fixture");
  const nowFlag = flagValue(argv, "--now");
  const now = nowFlag ? new Date(nowFlag) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`Invalid --now '${nowFlag}'`);

  // A fixture never calls the API. It must still run when CI sets GITHUB_EVENT_NAME=pull_request.
  if (fixture) {
    const payload = JSON.parse(readFileSync(fixture, "utf8"));
    const plan = planActions({ ...payload, now: payload.now ? new Date(payload.now) : now, rules: VOTE_RULES });
    console.log(formatPlan(plan, true));
    return;
  }

  const event = process.env.GITHUB_EVENT_NAME || "";
  if (event === "pull_request" || event === "pull_request_target") {
    throw new Error("Refusing to tally votes from a pull request event.");
  }

  const dryRun = argv.includes("--dry-run") || process.env.DRY_RUN === "1" || process.env.DRY_RUN === "true";

  const repository = flagValue(argv, "--repo") || process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const client = createGitHub({ token, repository });
  const plan = await run({
    client,
    now,
    dryRun,
    governanceUrl: governanceUrlFor(repository),
  });
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summaryMarkdown(plan, dryRun, repository)}\n`);
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
