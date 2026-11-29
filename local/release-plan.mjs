// Decide whether a desktop-release workflow run builds and whether it publishes.
// Stable tags are created by a person. This module never invents a v* tag.
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const UPSTREAM_REPOSITORY = "THATMUCH/agora-agents";
export const NIGHTLY_TAG = "nightly";
export const REQUIRED_CHECKS = ["test", "repo-config"];
export const STABLE_TAG = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA = /^[0-9a-f]{40}$/;

export function assertSha(value) {
  if (typeof value !== "string" || !SHA.test(value)) throw new Error("sha");
  return value;
}

export function assertStableTag(value) {
  if (typeof value !== "string" || !STABLE_TAG.test(value)) throw new Error("tag");
  return value;
}

function inactive(reason) {
  return {
    build: false,
    publish: null,
    tag: "",
    sha: "",
    checkout: "",
    prerelease: false,
    makeLatest: false,
    reason,
  };
}

export function requiredJobsPassed(jobs, required = REQUIRED_CHECKS) {
  if (!Array.isArray(jobs)) return false;
  return required.every((name) => {
    const found = jobs.filter((job) => job && job.name === name);
    return found.length > 0 && found.every((job) => job.conclusion === "success");
  });
}

export function planDesktopRelease({ eventName, repository, ref, sha, workflowRun, jobs }) {
  if (repository !== UPSTREAM_REPOSITORY) return inactive("fork");
  if (eventName === "workflow_dispatch") {
    if (ref !== "refs/heads/main") return inactive("branch");
    const commit = assertSha(sha);
    return {
      build: true,
      publish: null,
      tag: "",
      sha: commit,
      checkout: "refs/heads/main",
      prerelease: false,
      makeLatest: false,
      reason: "manual",
    };
  }
  if (eventName === "push") {
    const tagRef = typeof ref === "string" ? ref : "";
    if (!tagRef.startsWith("refs/tags/v")) return inactive("ref");
    const tag = assertStableTag(tagRef.slice("refs/tags/".length));
    const prerelease = tag.includes("-");
    const commit = assertSha(sha);
    return {
      build: true,
      publish: "stable",
      tag,
      sha: commit,
      checkout: `refs/tags/${tag}`,
      prerelease,
      makeLatest: !prerelease,
      reason: "tag",
    };
  }
  if (eventName === "workflow_run") {
    const run = workflowRun || {};
    if (run.event !== "push" || run.headBranch !== "main") return inactive("branch");
    if (run.headRepository !== UPSTREAM_REPOSITORY) return inactive("fork");
    if (run.conclusion !== "success") return inactive("ci");
    if (!requiredJobsPassed(jobs)) throw new Error("required checks did not pass: test, repo-config");
    const commit = assertSha(run.headSha);
    return {
      build: true,
      publish: "nightly",
      tag: NIGHTLY_TAG,
      sha: commit,
      checkout: commit,
      prerelease: true,
      makeLatest: false,
      reason: "nightly",
    };
  }
  return inactive("event");
}

export function planFromEvent({ eventName, repository, sha, event, jobs }) {
  if (!event || typeof event !== "object") throw new Error("event");
  if (eventName === "push") {
    return planDesktopRelease({ eventName, repository, ref: event.ref, sha: sha || event.after, jobs });
  }
  if (eventName === "workflow_dispatch") {
    return planDesktopRelease({ eventName, repository, ref: event.ref, sha, jobs });
  }
  if (eventName === "workflow_run") {
    const run = event.workflow_run && typeof event.workflow_run === "object" ? event.workflow_run : {};
    const head = run.head_repository && typeof run.head_repository === "object" ? run.head_repository.full_name : "";
    return planDesktopRelease({
      eventName,
      repository,
      sha,
      workflowRun: {
        event: run.event,
        headBranch: run.head_branch,
        headRepository: head,
        conclusion: run.conclusion,
        headSha: run.head_sha,
      },
      jobs,
    });
  }
  return planDesktopRelease({ eventName, repository, ref: event.ref, sha, jobs });
}

export function normalizeJob(job) {
  if (!job || typeof job.name !== "string" || typeof job.conclusion !== "string") throw new Error("jobs");
  return { name: job.name, conclusion: job.conclusion };
}

export function loadCiJobs(text) {
  const trimmed = String(text).trim();
  if (!trimmed) return [];
  const parsed = trimmed.startsWith("[")
    ? JSON.parse(trimmed)
    : trimmed.split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
  if (!Array.isArray(parsed)) throw new Error("jobs");
  return parsed.map((job) => normalizeJob(job));
}

export function formatGithubOutput(plan) {
  const publish = plan.publish ?? "none";
  if (!["none", "nightly", "stable"].includes(publish)) throw new Error("publish");
  if (plan.build) {
    assertSha(plan.sha);
    const checkoutOk =
      plan.checkout === plan.sha ||
      plan.checkout === "refs/heads/main" ||
      (typeof plan.checkout === "string" &&
        plan.checkout.startsWith("refs/tags/") &&
        STABLE_TAG.test(plan.checkout.slice("refs/tags/".length)));
    if (!checkoutOk) throw new Error("checkout");
    if (publish === "nightly" && plan.tag !== NIGHTLY_TAG) throw new Error("tag");
    if (publish === "stable") assertStableTag(plan.tag);
    if (publish === "none" && plan.tag !== "") throw new Error("tag");
  }
  const lines = {
    build: plan.build ? "true" : "false",
    publish,
    tag: plan.tag || "",
    sha: plan.sha || "",
    checkout: plan.checkout || "",
    prerelease: plan.prerelease ? "true" : "false",
    latest: plan.makeLatest ? "true" : "false",
  };
  for (const value of Object.values(lines)) {
    if (/[\r\n]/.test(value)) throw new Error("output");
  }
  return Object.entries(lines).map(([key, value]) => `${key}=${value}\n`).join("");
}

function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const eventName = process.env.GITHUB_EVENT_NAME;
  if (!eventPath) throw new Error("GITHUB_EVENT_PATH");
  if (!eventName) throw new Error("GITHUB_EVENT_NAME");
  const jobsFile = process.env.CI_JOBS_FILE;
  const jobs = jobsFile ? loadCiJobs(readFileSync(jobsFile, "utf8")) : null;
  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  const plan = planFromEvent({
    eventName,
    repository: process.env.GITHUB_REPOSITORY,
    sha: process.env.GITHUB_SHA,
    event,
    jobs,
  });
  const output = formatGithubOutput(plan);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  process.stdout.write(output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
