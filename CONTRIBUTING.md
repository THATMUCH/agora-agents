# Contributing

Thank you for helping. You can fork the project and take it wherever you like. You can also send your improvements back so everyone benefits.

Be kind. Assume good intentions, criticise code and not people, and welcome newcomers. The [code of conduct](CODE_OF_CONDUCT.md) applies to every space of this project.

## Ideas, proposals, and bugs

Share an early idea in [Discussions → Ideas](https://github.com/THATMUCH/agora-agents/discussions/categories/ideas).

When the idea is concrete enough to build, open a [feature proposal](https://github.com/THATMUCH/agora-agents/issues/new?template=feature-proposal.yml). People vote with 👍 and 👎. Please do not comment "+1". The rules, the threshold, and the maintainer decision are in [GOVERNANCE.md](GOVERNANCE.md).

For a big change, wait until the proposal is accepted before writing the code. The pull request should contain `Closes #<number>`.

Something broken? Open a [bug report](https://github.com/THATMUCH/agora-agents/issues/new?template=bug-report.yml). Questions go to [Discussions → Q&A](https://github.com/THATMUCH/agora-agents/discussions/categories/q-a).

A security vulnerability is private. Read [SECURITY.md](SECURITY.md) and use [Report a vulnerability](https://github.com/THATMUCH/agora-agents/security/advisories/new). Do not open a public issue.

Never include keys, tokens, personal data, or screenshots of private rooms.

## Labels

Status labels (`status:voting` through `status:released`, plus `top-voted`) are explained in [GOVERNANCE.md](GOVERNANCE.md). The full set, including colours, is [`.github/labels.yml`](.github/labels.yml).

Area labels match the proposal form: `approvals`, `orchestrator`, `memory`, `MCP/bots`, `frontend`, `i18n`, `deployment`.

Triage labels the maintainers already use: `priority:high`, `priority:medium`, `priority:low`, `bug`, `enhancement`, `documentation`, `security`, `good first issue`, `help wanted`, and `milestone:M0 Secure` through `milestone:M3 Open to community`.

[Good first issues](https://github.com/THATMUCH/agora-agents/issues?q=is%3Aopen+label%3A%22good+first+issue%22)

## Set up

```bash
npm ci
npm --prefix functions ci
npm run dev          # demo mode, no account needed
npm run desktop      # desktop app, everything local (docs/LOCAL.md)
npm run test:all     # interface, server and local-mode tests
npm run build        # type check and production build
```

To try the server side, use your own Firebase project ([docs/SETUP.md](docs/SETUP.md)).

## Pull requests

1. Fork, then create a branch: `feature/…` or `fix/…`.
2. Open the pull request against `THATMUCH/agora-agents`, including when you tried the change on a fork that hosts its own Firebase project.
3. Keep one subject per pull request.
4. Add or update tests. `npm run test:all` and `npm run build` must pass (GitHub runs both).
5. For a visible change, add a screenshot taken in demo mode.
6. Describe what changed, why, how you tested it, and what you did not test. Use the pull request template.

Contributions are accepted under the [Apache License 2.0](LICENSE) (see section 5 of the license). The copyright line is in [NOTICE](NOTICE).

## Releases (maintainers)

The desktop app is published by pushing a tag `v*`, for example `v0.1.0`. That runs [`.github/workflows/desktop-release.yml`](.github/workflows/desktop-release.yml), which builds unsigned archives on macOS (Apple silicon), Windows (x64), and Linux (x64) and attaches them to a GitHub Release. The notes are generated for that tag.

1. Set `version` in `package.json` to the same number without the `v`, and merge that change to `main`.
2. On the commit you want to ship: `git tag v0.1.0 && git push origin v0.1.0`.
3. Leave the GitHub Release to the workflow. Do not create it by hand.
4. A tag that contains a hyphen (`v0.1.0-rc.1`) is a prerelease. It is not offered as the latest download on the website.
5. To check the build without publishing, run **Desktop release** from the Actions tab. It uploads artifacts only.

Asset names, the packaging flags, and the planned auto-update are in [docs/LOCAL.md](docs/LOCAL.md#cut-a-release).

Auto-update is not built. When it is, `electron-updater` will read these GitHub Releases (the GitHub provider for `THATMUCH/agora-agents`, plus `latest-mac.yml`, `latest.yml`, and `latest-linux.yml`). It should wait until the builds are signed, because macOS and Windows will not install an unsigned update quietly.

## Style

- TypeScript, no `any` without a reason.
- Decisions go in pure, tested functions. Components and Firebase adapters stay thin.
- No new dependency without explaining why.
- Existing interface texts and code comments are in French. English is welcome in new code. Documentation for contributors is in English.

## Good first contributions

- **Translate the interface**: move the French strings into a translation file and add English.
- **New AI provider** ([how](docs/ARCHITECTURE.md#adding-an-ai-provider)).
- **Skills, next step**: several owners, transfer history, usage counter, a tool for bots to propose a skill.
- Long rooms: a "load older messages" button.
- Mobile layout.
- Verify email addresses before granting access.

## Working with AI agents

Pull requests written with AI agents are welcome. You are responsible for them: read the diff, run the tests, and say so in the description.
