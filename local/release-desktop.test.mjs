import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { formatSha256Sums, sha256File, writeSha256Sums } from "./checksums.mjs";
import {
  NIGHTLY_TAG,
  UPSTREAM_REPOSITORY,
  formatGithubOutput,
  loadCiJobs,
  planDesktopRelease,
  planFromEvent,
  requiredJobsPassed,
} from "./release-plan.mjs";
import {
  nightlyNotes,
  publishDesktopRelease,
  redactSecrets,
  releaseCommands,
  selectReleaseFiles,
  stableNotes,
} from "./release-publish.mjs";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const ARCHIVES = [
  "Agora-Agents-darwin-arm64.zip",
  "Agora-Agents-win32-x64.zip",
  "Agora-Agents-linux-x64.tar.gz",
];
const METADATA = ["latest-mac.yml", "latest.yml", "latest-linux.yml"];

const passed = [
  { name: "test", conclusion: "success" },
  { name: "repo-config", conclusion: "success" },
];

function nightlyRun(headSha, extra = {}) {
  return planDesktopRelease({
    eventName: "workflow_run",
    repository: UPSTREAM_REPOSITORY,
    workflowRun: {
      event: "push",
      headBranch: "main",
      headRepository: UPSTREAM_REPOSITORY,
      conclusion: "success",
      headSha,
      ...extra,
    },
    jobs: passed,
  });
}

test("nightly runs only after test and repo-config succeed on upstream main", () => {
  const plan = nightlyRun(SHA_B);
  assert.equal(plan.publish, "nightly");
  assert.equal(plan.tag, NIGHTLY_TAG);
  assert.equal(plan.sha, SHA_B);
  assert.equal(plan.checkout, SHA_B);
  assert.equal(plan.prerelease, true);
  assert.equal(plan.makeLatest, false);
  assert.equal(requiredJobsPassed(passed), true);
  assert.equal(requiredJobsPassed([{ name: "test", conclusion: "success" }]), false);

  const ignored = planFromEvent({
    eventName: "workflow_run",
    repository: UPSTREAM_REPOSITORY,
    sha: SHA_A,
    jobs: passed,
    event: {
      workflow_run: {
        event: "push",
        head_branch: "main",
        conclusion: "success",
        head_sha: SHA_B,
        head_repository: { full_name: UPSTREAM_REPOSITORY },
      },
    },
  });
  assert.equal(ignored.sha, SHA_B);
  assert.notEqual(ignored.sha, SHA_A);

  assert.equal(
    planDesktopRelease({
      eventName: "workflow_run",
      repository: UPSTREAM_REPOSITORY,
      workflowRun: {
        event: "pull_request",
        headBranch: "main",
        headRepository: UPSTREAM_REPOSITORY,
        conclusion: "success",
        headSha: SHA_B,
      },
      jobs: passed,
    }).build,
    false,
  );
  assert.equal(
    planDesktopRelease({
      eventName: "workflow_run",
      repository: UPSTREAM_REPOSITORY,
      workflowRun: {
        event: "push",
        headBranch: "main",
        headRepository: "someone/agora-agents",
        conclusion: "success",
        headSha: SHA_B,
      },
      jobs: passed,
    }).build,
    false,
  );
  assert.equal(
    planDesktopRelease({
      eventName: "workflow_run",
      repository: UPSTREAM_REPOSITORY,
      workflowRun: {
        event: "push",
        headBranch: "main",
        headRepository: UPSTREAM_REPOSITORY,
        conclusion: "failure",
        headSha: SHA_B,
      },
      jobs: passed,
    }).build,
    false,
  );
  assert.throws(
    () =>
      planDesktopRelease({
        eventName: "workflow_run",
        repository: UPSTREAM_REPOSITORY,
        workflowRun: {
          event: "push",
          headBranch: "main",
          headRepository: UPSTREAM_REPOSITORY,
          conclusion: "success",
          headSha: SHA_B,
        },
        jobs: [
          { name: "test", conclusion: "skipped" },
          { name: "repo-config", conclusion: "success" },
        ],
      }),
    /required checks/,
  );
});

test("stable tags publish, and a manual or branch push does not", () => {
  const stable = planDesktopRelease({
    eventName: "push",
    repository: UPSTREAM_REPOSITORY,
    ref: "refs/tags/v0.2.0",
    sha: SHA_A,
  });
  assert.equal(stable.publish, "stable");
  assert.equal(stable.tag, "v0.2.0");
  assert.equal(stable.checkout, "refs/tags/v0.2.0");
  assert.equal(stable.prerelease, false);
  assert.equal(stable.makeLatest, true);

  const preview = planDesktopRelease({
    eventName: "push",
    repository: UPSTREAM_REPOSITORY,
    ref: "refs/tags/v0.2.0-rc.1",
    sha: SHA_A,
  });
  assert.equal(preview.publish, "stable");
  assert.equal(preview.prerelease, true);
  assert.equal(preview.makeLatest, false);

  assert.equal(
    planDesktopRelease({
      eventName: "push",
      repository: UPSTREAM_REPOSITORY,
      ref: "refs/heads/main",
      sha: SHA_A,
    }).build,
    false,
  );
  assert.equal(
    planDesktopRelease({
      eventName: "push",
      repository: "someone/agora-agents",
      ref: "refs/tags/v0.2.0",
      sha: SHA_A,
    }).build,
    false,
  );
  assert.equal(
    planDesktopRelease({
      eventName: "workflow_dispatch",
      repository: UPSTREAM_REPOSITORY,
      ref: "refs/heads/main",
      sha: SHA_A,
    }).publish,
    null,
  );
  assert.equal(
    planDesktopRelease({
      eventName: "workflow_dispatch",
      repository: UPSTREAM_REPOSITORY,
      ref: "refs/heads/feature",
      sha: SHA_A,
    }).build,
    false,
  );
  assert.throws(
    () =>
      planDesktopRelease({
        eventName: "push",
        repository: UPSTREAM_REPOSITORY,
        ref: "refs/tags/v0.2",
        sha: SHA_A,
      }),
    /tag/,
  );
});

test("plan output is a single line per field", () => {
  const output = formatGithubOutput(nightlyRun(SHA_B));
  assert.match(output, new RegExp(`^build=true\npublish=nightly\ntag=nightly\nsha=${SHA_B}\ncheckout=${SHA_B}\nprerelease=true\nlatest=false\n$`));
  assert.throws(() => formatGithubOutput({ ...nightlyRun(SHA_B), sha: `${SHA_B}\nevil=1` }), /sha/);
});

test("CI job logs accept a JSON array or one object per line", () => {
  const line = JSON.stringify({ name: "test", conclusion: "success" });
  assert.deepEqual(loadCiJobs(`${line}\n${JSON.stringify({ name: "repo-config", conclusion: "success" })}`), passed);
  assert.deepEqual(loadCiJobs(JSON.stringify(passed)), passed);
  assert.deepEqual(loadCiJobs(" \n"), []);
});

test("the plan script writes GitHub outputs and stops when the required jobs failed", () => {
  const root = mkdtempSync(join(tmpdir(), "agora-plan-"));
  const eventPath = join(root, "event.json");
  const jobsPath = join(root, "jobs.jsonl");
  const outputPath = join(root, "output.txt");
  writeFileSync(
    eventPath,
    JSON.stringify({
      workflow_run: {
        event: "push",
        head_branch: "main",
        conclusion: "success",
        head_sha: SHA_B,
        head_repository: { full_name: UPSTREAM_REPOSITORY },
      },
    }),
  );
  writeFileSync(jobsPath, passed.map((job) => JSON.stringify(job)).join("\n"));
  const script = fileURLToPath(new URL("./release-plan.mjs", import.meta.url));
  try {
    const stdout = execFileSync(process.execPath, [script], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_EVENT_NAME: "workflow_run",
        GITHUB_REPOSITORY: UPSTREAM_REPOSITORY,
        GITHUB_SHA: SHA_A,
        GITHUB_OUTPUT: outputPath,
        CI_JOBS_FILE: jobsPath,
      },
    });
    assert.match(stdout, /publish=nightly/);
    assert.match(readFileSync(outputPath, "utf8"), new RegExp(`sha=${SHA_B}`));
    writeFileSync(jobsPath, JSON.stringify({ name: "test", conclusion: "failure" }));
    assert.throws(
      () =>
        execFileSync(process.execPath, [script], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          env: {
            PATH: process.env.PATH,
            GITHUB_EVENT_PATH: eventPath,
            GITHUB_EVENT_NAME: "workflow_run",
            GITHUB_REPOSITORY: UPSTREAM_REPOSITORY,
            GITHUB_SHA: SHA_A,
            CI_JOBS_FILE: jobsPath,
          },
        }),
      /required checks/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("checksum lines are sha256sum compatible and skip links", async () => {
  const digest = "ab".repeat(32);
  assert.equal(formatSha256Sums([{ name: "b.txt", sha256: digest }, { name: "a.txt", sha256: digest }]), `${digest}  a.txt\n${digest}  b.txt\n`);
  assert.throws(() => formatSha256Sums([{ name: "SHA256SUMS", sha256: digest }]), /asset/);
  const root = mkdtempSync(join(tmpdir(), "agora-sum-"));
  const real = join(root, "real.txt");
  writeFileSync(real, "agora");
  const link = join(root, "linked.txt");
  symlinkSync(real, link);
  try {
    await assert.rejects(() => sha256File(link), /asset/);
    writeFileSync(join(root, ARCHIVES[2]), "linux");
    const sums = await writeSha256Sums(root, [ARCHIVES[2]]);
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: root });
    assert.equal(readFileSync(sums, "utf8").includes("SHA256SUMS"), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("nightly uploads archives only, and stable keeps channel files", () => {
  assert.deepEqual(selectReleaseFiles([...ARCHIVES, ...METADATA, "SHA256SUMS", "notes.md"], "nightly"), [...ARCHIVES].sort());
  assert.deepEqual(selectReleaseFiles([...METADATA, ...ARCHIVES], "stable"), [...ARCHIVES, ...METADATA].sort());
  assert.throws(() => selectReleaseFiles(ARCHIVES, "stable"), /missing latest-mac.yml/);
});

function fakeGh({ exists = false, assets = [], body = "## What's Changed\n* Fix the door", failOn } = {}) {
  const calls = [];
  const execFile = (cmd, args) => {
    if (cmd !== "gh") throw new Error("cmd");
    calls.push(args);
    if (failOn && args.join(" ").includes(failOn)) {
      const error = new Error("failed");
      error.status = 4;
      error.stderr = "Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789";
      throw error;
    }
    if (args[0] === "release" && args[1] === "view") {
      if (!exists) {
        const error = new Error("missing");
        error.status = 1;
        error.stderr = "release not found";
        throw error;
      }
      return JSON.stringify({ tagName: args[2], isPrerelease: true, assets: assets.map((name) => ({ name })) });
    }
    if (args[0] === "api" && args[2] === "POST") return JSON.stringify({ name: "v0.2.0", body });
    return "";
  };
  return { calls, execFile };
}

test("a new stable release verifies the tag and prepends generated notes", async () => {
  const root = mkdtempSync(join(tmpdir(), "agora-stable-"));
  for (const name of [...ARCHIVES, ...METADATA]) writeFileSync(join(root, name), `bytes-${name}`);
  const gh = fakeGh();
  try {
    const result = await publishDesktopRelease({
      kind: "stable",
      tag: "v0.2.0",
      sha: SHA_A,
      prerelease: false,
      makeLatest: true,
      assetDir: root,
      execFile: gh.execFile,
    });
    const create = gh.calls.find((args) => args[1] === "create");
    assert.ok(create.includes("--verify-tag"));
    assert.ok(create.includes("--latest"));
    assert.equal(create.includes("--latest=false"), false);
    assert.equal(create.includes("--target"), false);
    assert.equal(gh.calls.some((args) => args.includes("force=true")), false);
    assert.ok(create.some((arg) => arg.endsWith("SHA256SUMS")));
    assert.ok(create.some((arg) => arg.endsWith("latest-mac.yml")));
    const notes = readFileSync(result.notesFile, "utf8");
    assert.match(notes, /Unsigned desktop builds/);
    assert.match(notes, /What's Changed/);
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: root });
    assert.equal(stableNotes("Hello", "notes").includes("Hello"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an existing nightly pre-release replaces assets and is never latest", async () => {
  const root = mkdtempSync(join(tmpdir(), "agora-nightly-"));
  for (const name of [...ARCHIVES, ...METADATA]) writeFileSync(join(root, name), `bytes-${name}`);
  const gh = fakeGh({ exists: true, assets: [...ARCHIVES, "obsolete.zip", "latest-mac.yml"] });
  try {
    await publishDesktopRelease({
      kind: "nightly",
      tag: "nightly",
      sha: SHA_B,
      prerelease: true,
      makeLatest: false,
      assetDir: root,
      execFile: gh.execFile,
    });
    const flat = gh.calls.flat();
    assert.equal(flat.includes("--verify-tag"), false);
    assert.equal(flat.includes("--latest"), false);
    assert.ok(flat.includes("--latest=false"));
    assert.ok(flat.includes("--prerelease"));
    assert.equal(flat.includes("--target"), false);
    assert.equal(gh.calls.some((args) => args[1] === "create"), false);
    assert.ok(gh.calls.some((args) => args[1] === "upload" && args.includes("--clobber") && args.some((arg) => arg.endsWith(".tar.gz"))));
    assert.equal(gh.calls.some((args) => args[1] === "upload" && args.some((arg) => arg.endsWith(".yml"))), false);
    assert.ok(gh.calls.some((args) => args[1] === "delete-asset" && args.includes("obsolete.zip")));
    assert.ok(gh.calls.some((args) => args[1] === "delete-asset" && args.includes("latest-mac.yml")));
    const move = gh.calls.find((args) => args[0] === "api" && args[2] === "PATCH");
    assert.ok(move.includes(`repos/${UPSTREAM_REPOSITORY}/git/refs/tags/nightly`));
    assert.equal(move[move.indexOf("-f") + 1], `sha=${SHA_B}`);
    assert.equal(move.at(-1), "force=true");
    assert.equal(gh.calls.some((args) => args[2] === "POST"), false);
    const sums = readFileSync(join(root, "SHA256SUMS"), "utf8");
    assert.equal(sums.includes(".yml"), false);
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: root });
    assert.match(nightlyNotes({ sha: SHA_B, repository: UPSTREAM_REPOSITORY }), new RegExp(SHA_B));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("stable commands never create a tag, and nightly commands stay on that tag", () => {
  const notes = "/tmp/notes.md";
  const assets = [...ARCHIVES.map((name) => `/dist/${name}`), "/dist/SHA256SUMS"];
  const stable = releaseCommands({
    kind: "stable",
    tag: "v0.2.0",
    sha: SHA_A,
    notesFile: notes,
    assets,
    repository: UPSTREAM_REPOSITORY,
    exists: true,
    remoteNames: ["old.bin"],
  });
  assert.equal(stable.flat().includes("--target"), false);
  assert.equal(stable.flat().includes("force=true"), false);
  assert.ok(stable[0].includes("--verify-tag"));
  assert.ok(stable.some((args) => args.includes("old.bin") && args[1] === "delete-asset"));
  const preview = releaseCommands({
    kind: "stable",
    tag: "v0.2.0-rc.1",
    sha: SHA_A,
    notesFile: notes,
    assets,
    repository: UPSTREAM_REPOSITORY,
    exists: false,
    remoteNames: [],
  });
  assert.ok(preview[0].includes("--verify-tag"));
  assert.ok(preview[0].includes("--prerelease"));
  assert.ok(preview[0].includes("--latest=false"));
  assert.equal(preview[0].includes("--target"), false);

  const created = releaseCommands({
    kind: "nightly",
    tag: "nightly",
    sha: SHA_B,
    notesFile: notes,
    assets,
    repository: UPSTREAM_REPOSITORY,
    exists: false,
    remoteNames: [],
  });
  assert.equal(created[0][1], "create");
  assert.equal(created[0][2], "nightly");
  assert.ok(created[0].includes("--target"));
  assert.equal(created[0][created[0].indexOf("--target") + 1], SHA_B);
  assert.equal(created.at(-1).includes("force=true"), true);
  assert.throws(
    () =>
      releaseCommands({
        kind: "stable",
        tag: "nightly",
        sha: SHA_A,
        notesFile: notes,
        assets,
        repository: UPSTREAM_REPOSITORY,
        exists: false,
        remoteNames: [],
      }),
    /tag/,
  );
});

test("publish failures redact tokens and do not upload when an archive is missing", async () => {
  assert.match(redactSecrets("Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789"), /Bearer \[redacted\]/);
  assert.doesNotMatch(redactSecrets("GH_TOKEN=github_pat_abc_def"), /abc_def/);
  const root = mkdtempSync(join(tmpdir(), "agora-redact-"));
  for (const name of ARCHIVES) writeFileSync(join(root, name), name);
  const gh = fakeGh({ failOn: "view" });
  try {
    await assert.rejects(
      () =>
        publishDesktopRelease({
          kind: "nightly",
          tag: "nightly",
          sha: SHA_B,
          prerelease: true,
          makeLatest: false,
          assetDir: root,
          execFile: gh.execFile,
        }),
      (error) => {
        assert.match(error.message, /\[redacted\]/);
        assert.doesNotMatch(error.message, /ghp_abcdefghijklmnopqrstuvwxyz0123456789/);
        return true;
      },
    );
    rmSync(join(root, ARCHIVES[1]));
    const empty = fakeGh();
    await assert.rejects(
      () =>
        publishDesktopRelease({
          kind: "nightly",
          tag: "nightly",
          sha: SHA_B,
          prerelease: true,
          makeLatest: false,
          assetDir: root,
          execFile: empty.execFile,
        }),
      /missing Agora-Agents-win32-x64.zip/,
    );
    assert.equal(empty.calls.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the workflow file is the desktop release contract", () => {
  const text = readFileSync(new URL("../.github/workflows/desktop-release.yml", import.meta.url), "utf8");
  assert.match(text, /group: desktop-release/);
  assert.match(text, /cancel-in-progress: false/);
  assert.match(text, /THATMUCH\/agora-agents/);
  assert.match(text, /node local\/release-plan\.mjs/);
  assert.match(text, /node local\/release-publish\.mjs/);
  assert.doesNotMatch(text, /pull_request_target/);
  assert.doesNotMatch(text, /echo[^\n]*github\.token/);
  assert.doesNotMatch(text, /echo[^\n]*(GH_TOKEN|GITHUB_TOKEN)/);
});
