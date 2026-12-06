# Releasing the desktop app

[`.github/workflows/desktop-release.yml`](../.github/workflows/desktop-release.yml) builds unsigned archives and publishes them to GitHub Releases for [THATMUCH/agora-agents](https://github.com/THATMUCH/agora-agents). A fork can contain the file, but every job stops unless the workflow is running in that repository. The workflow does not run on pull requests.

Builds run on macOS (Apple silicon), Windows (x64), and Linux (x64). The asset names stay the same:

| System | File |
| --- | --- |
| macOS (Apple silicon) | `Agora-Agents-darwin-arm64.zip` |
| Windows (x64) | `Agora-Agents-win32-x64.zip` |
| Linux (x64) | `Agora-Agents-linux-x64.tar.gz` |

Nightly publishes and stable publishes share one concurrency group, `desktop-release`. A run that is already going is not cancelled. The next one waits, so two runs cannot upload at the same time, and an older nightly cannot overwrite a newer one.

The jobs use the runner's `gh` CLI. They do not use a third-party action. The plan job can read the repository and the CI job list. The build jobs can read the repository and upload artifacts. The publish job can write release contents and read artifacts. No step prints the token.

## Nightly

A push to `main` runs the CI workflow. When that run finishes successfully, this workflow starts on the commit CI tested (`head_sha`), not on a later commit that landed while CI was running. It reads the jobs from that run (`filter=latest`, so a re-run uses the latest attempt) and continues only when the jobs named `test` and `repo-config` both succeeded.

The publish replaces the assets on the pre-release tagged `nightly`:

- the three archives
- `SHA256SUMS`

The release is marked as a pre-release and is not marked Latest. GitHub's `/releases/latest` therefore does not point at it, and the project site keeps offering the stable download. Channel files (`latest-mac.yml`, `latest.yml`, `latest-linux.yml`) are built with the archives and kept as workflow artifacts, but they are not attached to the nightly release.

The same file names are uploaded again on the next green push. An asset that this pipeline no longer produces is deleted. `gh release upload --clobber` deletes the previous file of the same name before the new one is uploaded. If that upload fails, the next green push on `main` uploads it again.

The `nightly` tag is moved to the commit that was built. That is the only tag this workflow creates. It does not create `v*` tags. The first green push after this workflow is on `main` creates the pre-release. Until then, the nightly link 404s. Updating `refs/tags/nightly` uses the workflow token. A ruleset that blocks tag updates fails the job after the new assets are uploaded. Replacing assets also needs mutable releases: an immutable-release setting refuses the upload.

## Cut a stable release

The workflow does not choose a version and does not create the git tag. Pushing the tag is the release.

1. Set `version` in `package.json` to the number you are shipping. For tag `v0.1.0`, the field is `0.1.0`. The packaged app reads that field. Merge the change to `main`.
2. On that commit, which needs to contain this workflow: `git tag v0.1.0 && git push origin v0.1.0`.
3. The workflow checks the tag against `version`, builds the three unsigned archives, writes the channel files and `SHA256SUMS`, and publishes the GitHub Release for that tag.
4. Leave the Release to the workflow. Do not create it by hand.

Release notes are GitHub's generated notes for the tag (merged pull requests, grouped by [`.github/release.yml`](../.github/release.yml)), with a short unsigned-build notice in front. The publish step passes `--verify-tag`, so a missing tag fails the job instead of creating one.

A tag that contains a hyphen, such as `v0.1.0-rc.1`, is a prerelease. It is not marked Latest. The website does not offer it, and the app does not install it over a stable version.

The tag has to match `version` (`v0.1.0` for `0.1.0`). The metadata step fails the build when it does not.

## Checksums

`SHA256SUMS` is a SHA-256 digest of each published archive. On a stable release it also covers the channel files. It does not list itself. From a directory that contains the downloaded files:

```bash
sha256sum -c SHA256SUMS
```

The packaged app does not read this file. It checks the SHA-512 recorded in the channel file of the latest stable release.

## Updates and the nightly channel

A packaged app looks up

`https://github.com/THATMUCH/agora-agents/releases/latest/download/`

plus `latest-mac.yml`, `latest.yml`, or `latest-linux.yml`. GitHub resolves `/releases/latest` to the newest release that is not a prerelease, so the nightly pre-release is not a candidate. The download allowlist accepts version tags (`vX.Y.Z` or `vX.Y.Z-…`) and refuses the tag `nightly`. A prerelease version is also not offered to a stable install.

There is no setting to opt into nightly. The preference file only stores whether automatic checks are on, and a nightly build keeps the `version` already in `package.json`, so it is not a newer semver than the stable app of that version. An in-app channel would need a new preference, a second feed URL, and a version policy. Until then, install a nightly by downloading it from the [nightly release](https://github.com/THATMUCH/agora-agents/releases/tag/nightly).

The checkbox in the AI settings only turns the stable check on or off. `npm run desktop` and `npm run local` are not packaged, so they do not contact GitHub.

## Hardening of the released app

`node local/package.mjs` turns off, with [Electron fuses](https://www.electronjs.org/docs/latest/tutorial/fuses), the ways of making the packaged program do something else:

- `RunAsNode` is off: nobody can start the app's own binary as a plain Node.js interpreter with `ELECTRON_RUN_AS_NODE`. This matters because a command you approve in the terminal panel runs with your rights, and it could otherwise use the app as a free interpreter.
- `EnableNodeOptionsEnvironmentVariable` and `EnableNodeCliInspectArguments` are off: `NODE_OPTIONS` and `--inspect` cannot inject code.
- `OnlyLoadAppFromAsar` is on: the app only loads its code from `app.asar`.
- `EnableEmbeddedAsarIntegrityValidation` is on for a macOS app built on macOS, where packaging writes the digest. It stays off elsewhere, because switching it on without a digest stops the app from starting.

`GrantFileProtocolExtraPrivileges` is left on: the app opens its own settings and panel pages from files, and with it off Electron cannot load them from `app.asar`.

The fuses are burned in before any macOS signature, because they change the program file. They do not apply to `npm run desktop`, which runs the plain Electron binary. See what a build has with `npx @electron/fuses read --app "<path to the app>"`.

## macOS signing

The archives are unsigned (`node local/package.mjs --unsigned`). macOS may warn before the app opens, and the app cannot install an update on macOS. An ad-hoc signature (`codesign -`, which `npm run desktop:package` uses on your own Mac) is not enough. Installing from the app needs:

- an Apple Developer Program membership
- a Developer ID Application certificate (not a development or ad-hoc identity)
- the app and its nested helpers signed with the hardened runtime
- notarization, with the ticket stapled to the app
- an update zip whose root is `Agora Agents.app`

Until those exist, a newer macOS release is announced in the app and the button opens the release page. Windows and Linux can apply the published archive after the SHA-512 check and a confirmation. The check itself, and what a certificate would change on Windows, is described in [LOCAL.md](LOCAL.md#what-signing-would-change).

## Manual build

Actions → Desktop release → Run workflow, with the branch set to `main`. That uploads the three archives as workflow artifacts. It does not create or edit a release, and it does not need a tag.
