#!/usr/bin/env python3
"""Check repository YAML and the community-health files this pull request adds."""

import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
errors = []


def fail(message):
    errors.append(message)


def load(path):
    text = (ROOT / path).read_text(encoding="utf-8")
    return yaml.safe_load(text), text


def triggers(data):
    # PyYAML 1.1 treats the bare key "on" as boolean True.
    if True in data:
        return data[True]
    return data.get("on")


def main():
    notice = (ROOT / "NOTICE").read_text(encoding="utf-8")
    # The project copyright line stays first. Third-party attributions (for example an MIT port) are appended after it.
    required_notice = "agora-agents, copyright 2026 Thomas Millet\n"
    if not notice.startswith(required_notice) or not notice.endswith("\n"):
        fail("NOTICE must start with the required copyright line and end with a newline")
    zooid = "Portions derived from Zooid (https://github.com/zooid-ai/zooid), Copyright (c) 2026 Zooid contributors, MIT License"
    if notice.count(zooid) != 1:
        fail("NOTICE must contain the Zooid attribution exactly once")

    for gone in (".github/ISSUE_TEMPLATE/bug.md", ".github/ISSUE_TEMPLATE/idea.md"):
        if (ROOT / gone).exists():
            fail(f"{gone} should be replaced by a YAML form")

    config, _ = load(".github/ISSUE_TEMPLATE/config.yml")
    if config.get("blank_issues_enabled") is not False:
        fail("blank_issues_enabled must be false")
    links = " ".join(item["url"] for item in config["contact_links"])
    for piece in (
        "/discussions/categories/ideas",
        "/discussions/categories/q-a",
        "/security/advisories/new",
    ):
        if piece not in links:
            fail(f"contact link missing {piece}")

    proposal, proposal_text = load(".github/ISSUE_TEMPLATE/feature-proposal.yml")
    if proposal["labels"] != ["proposal", "status:voting"]:
        fail("feature proposal labels must be proposal and status:voting")
    ids = [item.get("id") for item in proposal["body"] if item.get("id")]
    for required in ("discussion", "problem", "solution", "area", "checks"):
        if required not in ids:
            fail(f"feature proposal missing field {required}")
    area = next(item for item in proposal["body"] if item.get("id") == "area")
    expected_areas = [
        "approvals",
        "orchestrator",
        "memory",
        "MCP/bots",
        "frontend",
        "i18n",
        "deployment",
        "other",
    ]
    if area["attributes"]["options"] != expected_areas:
        fail(f"area options are {area['attributes']['options']}")
    checks = next(item for item in proposal["body"] if item.get("id") == "checks")
    options = checks["attributes"]["options"]
    if options[0]["label"] != "I searched existing proposals" or options[0]["required"] is not True:
        fail("search checkbox must be required")
    if options[1]["label"] != "I'd help implement it" or options[1].get("required") not in (False, None):
        fail("help checkbox must be optional")
    if "do not comment" not in proposal_text.lower() and "Do not comment" not in proposal_text:
        fail("feature proposal must tell people not to comment +1")

    bug, _ = load(".github/ISSUE_TEMPLATE/bug-report.yml")
    if bug["labels"] != ["bug"]:
        fail("bug report must be labelled bug")
    bug_ids = [item.get("id") for item in bug["body"] if item.get("id")]
    for required in ("what", "steps", "environment"):
        if required not in bug_ids:
            fail(f"bug report missing {required}")

    ideas, _ = load(".github/DISCUSSION_TEMPLATE/ideas.yml")
    if not any(item.get("type") != "markdown" for item in ideas["body"]):
        fail("ideas discussion form needs a field")

    votes, _ = load(".github/workflows/proposal-votes.yml")
    vote_on = triggers(votes)
    if "schedule" not in vote_on or "workflow_dispatch" not in vote_on:
        fail("proposal votes must run on a schedule and workflow_dispatch")
    if "pull_request" in vote_on or "pull_request_target" in vote_on:
        fail("proposal votes must not run on pull requests")
    if "dry_run" not in vote_on["workflow_dispatch"]["inputs"]:
        fail("proposal votes needs a dry_run input")
    perms = votes["permissions"]
    if perms.get("contents") != "read" or perms.get("issues") != "write":
        fail(f"proposal votes permissions are {perms}")

    labels_wf, _ = load(".github/workflows/labels.yml")
    if labels_wf["permissions"].get("issues") != "write":
        fail("label sync needs issues: write")
    if "workflow_dispatch" not in triggers(labels_wf):
        fail("label sync needs workflow_dispatch")

    for path in (
        ".github/workflows/ci.yml",
        ".github/workflows/proposal-votes.yml",
        ".github/workflows/labels.yml",
    ):
        text = (ROOT / path).read_text(encoding="utf-8")
        if "uses: actions/" in text and "@v" not in text:
            fail(f"{path} must pin actions by major version")

    dependabot, _ = load(".github/dependabot.yml")
    ecosystems = {(item["package-ecosystem"], item["directory"]) for item in dependabot["updates"]}
    for expected in {("npm", "/"), ("npm", "/functions"), ("github-actions", "/")}:
        if expected not in ecosystems:
            fail(f"dependabot missing {expected}")
    for item in dependabot["updates"]:
        if item["schedule"]["interval"] != "weekly":
            fail("dependabot schedule must be weekly")
        grouped = yaml.dump(item.get("groups", {}))
        if "minor" not in grouped or "patch" not in grouped:
            fail(f"dependabot group missing minor/patch for {item['directory']}")

    release, _ = load(".github/release.yml")
    titles = [category["title"] for category in release["changelog"]["categories"]]
    for title in ("Features", "Fixes", "Security", "Docs"):
        if title not in titles:
            fail(f"release notes missing {title}")

    owners = (ROOT / ".github/CODEOWNERS").read_text(encoding="utf-8")
    if "* @tomtomgo92" not in owners:
        fail("CODEOWNERS must assign * to @tomtomgo92")

    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    for piece in (
        "actions/workflows/ci.yml/badge.svg",
        "GOVERNANCE.md",
        "discussions",
        "issues/new/choose",
        "sort%3Areactions-%2B1-desc",
        "does not cover the LLM models",
        "https://github.com/THATMUCH/agora-agents/releases/latest",
        "https://github.com/THATMUCH/agora-agents/releases/tag/nightly",
        "docs/RELEASING.md",
    ):
        if piece not in readme:
            fail(f"README missing {piece}")

    releasing = (ROOT / "docs/RELEASING.md").read_text(encoding="utf-8")
    for piece in ("Developer ID", "nightly", "SHA256SUMS", "package.json"):
        if piece not in releasing:
            fail(f"docs/RELEASING.md missing {piece}")

    workflow_dir = ROOT / ".github" / "workflows"
    for path in sorted(workflow_dir.glob("*.yml")):
        text = path.read_text(encoding="utf-8")
        if re.search(r"(?m)^\s*pull_request_target\s*:", text):
            fail(f"{path.name} must not use pull_request_target")
        for match in re.finditer(r"(?m)^\s*uses:\s*([^\s#]+)", text):
            use = match.group(1).strip().strip("'\"")
            if use.startswith("actions/") or use.startswith("./"):
                continue
            if re.search(r"@[0-9a-f]{40}$", use):
                continue
            fail(f"{path.name} uses unpinned third-party action {use}")
    desktop = (workflow_dir / "desktop-release.yml").read_text(encoding="utf-8")
    for piece in (
        "concurrency:",
        "group: desktop-release",
        "cancel-in-progress: false",
        "THATMUCH/agora-agents",
        "workflow_run:",
    ):
        if piece not in desktop:
            fail(f"desktop-release.yml missing {piece}")

    security = (ROOT / "SECURITY.md").read_text(encoding="utf-8")
    if "https://github.com/THATMUCH/agora-agents/security/advisories/new" not in security:
        fail("SECURITY.md must link the private advisory form")

    contributing = (ROOT / "CONTRIBUTING.md").read_text(encoding="utf-8")
    if "GOVERNANCE.md" not in contributing or "Discussions" not in contributing:
        fail("CONTRIBUTING.md must send ideas to Discussions and link GOVERNANCE.md")

    template = (ROOT / ".github/pull_request_template.md").read_text(encoding="utf-8")
    for piece in ("Closes #N", "How it was tested", "Tests pass", "Docs updated", "No secrets committed"):
        if piece not in template:
            fail(f"pull request template missing {piece}")

    conduct = (ROOT / "CODE_OF_CONDUCT.md").read_text(encoding="utf-8")
    if "version 2.1" not in conduct or "security/advisories/new" not in conduct:
        fail("CODE_OF_CONDUCT.md must be Contributor Covenant 2.1 with the private contact")

    if errors:
        print("\n".join(errors))
        raise SystemExit(1)
    print("repository configuration ok")


if __name__ == "__main__":
    main()
