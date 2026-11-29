# Governance

Agora Agents is maintained by [THATMUCH](https://github.com/THATMUCH). Anyone can propose a feature. The community votes with reactions, and the maintainers decide what to build.

A passing vote raises a proposal's priority. The maintainers still choose whether to build it. A decline after a passing vote is a veto, and it needs a written reason about the project: scope, security, cost, or a conflict with how the product works.

## Lifecycle

1. **Idea.** Open a discussion in [Ideas](https://github.com/THATMUCH/agora-agents/discussions/categories/ideas). An idea can be rough.
2. **Proposal.** When the idea is concrete, open a [feature proposal](https://github.com/THATMUCH/agora-agents/issues/new?template=feature-proposal.yml). It is labelled `proposal` and `status:voting`.
3. **Vote.** People vote with 👍 and 👎 for 30 days. The rules are below.
4. **Vote passed.** The daily workflow adds `status:vote-passed` and comments.
5. **Maintainer decision.** Within 7 days of that label, maintainers do one of the following, and the comment is required:
   - **Accept.** Add `status:accepted` and a milestone, and remove `status:vote-passed`. The issue stays open.
   - **Decline.** Add `status:declined`, remove `status:vote-passed`, close the issue, and say why.
   - **Needs info.** Add `status:needs-info` and say what is missing. The issue stays open.
6. **Planned.** Add `status:planned` when the accepted proposal is scheduled on a milestone.
7. **In progress.** A pull request contains `Closes #<number>`, and the issue is labelled `status:in-progress`.
8. **Released.** When that change ships, the issue is labelled `status:released`.

Bugs do not use this vote. Open a [bug report](https://github.com/THATMUCH/agora-agents/issues/new?template=bug-report.yml). Security reports stay private ([SECURITY.md](SECURITY.md)).

## How to vote

One vote per GitHub account.

Only 👍 and 👎 count. Any other reaction is ignored. Please do not comment "+1" or "−1". Comments are for questions and for changes to the proposal.

If an account adds both 👍 and 👎, only the later of the two counts. If both were added in the same second, the 👍 counts. Reactions from deleted accounts are ignored.

Maintainers vote as accounts, the same way as everyone else. Accepting or declining is a separate step.

The 30 days start when the `status:voting` label was applied. If a maintainer removes that label and applies it again, the latest time is the start. If that time cannot be read, the 30 days start when the issue was opened.

## Threshold

A proposal passes when both are true:

- at least **10** 👍
- at least 3 times as many 👍 as 👎

Examples: 10 👍 and 0 👎 passes. 10 👍 and 3 👎 passes, because 10 is at least 9. 10 👍 and 4 👎 does not. 9 👍 and 0 👎 does not.

If the threshold is met and the 30 days have also elapsed before the daily job runs, the proposal still passes.

## If the vote expires

If 30 days pass without the threshold, the workflow closes the issue as **not planned**, removes `status:voting`, and comments the tally.

Anyone can reopen it with new information: what changed, or why the old tally no longer fits. Reopening alone does not start a new vote. A maintainer removes `status:voting` and applies it again, which starts a new 30-day window.

## Top 5 and the monthly note

The workflow labels the five open proposals in `status:voting` with the most 👍 as `top-voted`, and removes that label from every other issue.

Ordering: more 👍 first; for a tie, fewer 👎; then the smaller issue number. A proposal with no 👍 is not labelled `top-voted`. If fewer than five proposals have a 👍, only those are labelled.

Once a month, maintainers post those five in [Announcements](https://github.com/THATMUCH/agora-agents/discussions/categories/announcements), with the tally and a link to each issue. The workflow does not post that note. The Actions log of "Proposal votes" lists the current five, which can be copied into the post.

Search: `is:open label:proposal sort:reactions-+1-desc`

[Open proposals, most 👍 first](https://github.com/THATMUCH/agora-agents/issues?q=is%3Aopen+label%3Aproposal+sort%3Areactions-%2B1-desc)

## Labels

The full set, with colours and descriptions, is [`.github/labels.yml`](.github/labels.yml). [Sync labels](.github/workflows/labels.yml) creates missing labels and updates colour and description. It does not delete a label that is absent from the file.

Until those labels exist, a feature proposal cannot receive `proposal` and `status:voting`. Run the sync after the file changes. Locally, from a checkout:

```bash
export GITHUB_REPOSITORY=THATMUCH/agora-agents
export GITHUB_TOKEN="$(gh auth token)"
node .github/scripts/sync-labels.mjs --dry-run
node .github/scripts/sync-labels.mjs
```

Area labels (`approvals`, `orchestrator`, `memory`, `MCP/bots`, `frontend`, `i18n`, `deployment`) match the proposal form. "Other" does not add a label. Maintainers add the area label, and add `help wanted` when the author checked "I'd help implement it".

These labels describe work the maintainers already track. They are separate from the vote:

- `priority:high`, `priority:medium`, `priority:low`
- `bug`, `enhancement`, `documentation`, `security`, `good first issue`, `help wanted`
- `milestone:M0 Secure` through `milestone:M3 Open to community`, which match the [milestones](https://github.com/THATMUCH/agora-agents/milestones)

## Automation

[`.github/workflows/proposal-votes.yml`](.github/workflows/proposal-votes.yml) runs every day at 06:15 UTC, and when a maintainer starts it by hand.

- It only looks at open issues labelled `proposal` and `status:voting`.
- It can add `status:vote-passed` and `top-voted`, remove `status:voting` and `top-voted`, comment, and close an expired proposal as not planned.
- It also removes `status:voting` and `top-voted` from proposals that are already closed, so a closed issue does not stay in the vote.
- It does not open or merge pull requests, and it does not accept, decline, or release a proposal.
- The 7-day maintainer decision and the monthly announcement are done by people, not by the workflow.

**Dry run** leaves issues unchanged. In the Actions tab, run "Proposal votes" and set dry run. Locally:

```bash
node --test .github/scripts/proposal-votes.test.mjs
node .github/scripts/proposal-votes.mjs --fixture .github/scripts/fixtures/sample.json
```

The job uses `contents: read` and `issues: write` on the built-in `GITHUB_TOKEN`. It does not use a personal access token.

A Projects board can group issues by these labels with GitHub's own project workflows. Writing 👍 counts into a Projects number field would need a token with access to Projects. This repository does not keep that token, and this workflow does not update a board.

## Who decides

[@tomtomgo92](https://github.com/tomtomgo92) is the code owner ([`.github/CODEOWNERS`](.github/CODEOWNERS)). In this document, a maintainer is a person with write access who is acting for the project.
