# AGENTS.md

Agora Agents is a self-hosted chat room where several AI agents share a room and a human stays in charge. An optional orchestrator, using an AI you choose, gives one bot the floor at a time and proposes decisions that only a human can approve. The same server code runs in your own Firebase project or, with no cloud account, on your computer (SQLite and Electron). License: [Apache-2.0](LICENSE).

## Layout

| Path | Role |
| --- | --- |
| `src/` | React + Vite interface. `src/components` is the UI. `src/data` holds the logic and stores. |
| `functions/` | Cloud Functions: orchestrator, MCP server, OAuth. TypeScript in `functions/src`, compiled to `functions/lib`. |
| `local/` | Local mode. Reuses `functions/src` unchanged. `local/server` is the Node server and SQLite store, `local/desktop` the Electron shell, `local/client` the stand-in for `firebase/*`. |
| `site/` | Static project site (GitHub Pages). Translations live in `site/i18n`. |
| `docs/` | Setup, architecture, local mode, connecting bots, launcher. |
| `tools/launcher/` | Small process that wakes and sleeps bots for a hosted instance. |
| `.github/` | Workflows, issue forms, and the scripts the `repo-config` job runs. |

A new server function in `functions/src` is picked up by both backends. A new Firestore query also has to be implemented in `local/server/db.ts` and `local/client/firestore.ts`. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Requirements

Node.js 22 or later. CI uses Node 22. Local mode needs Node.js **22.13 or later** (`node:sqlite`).

## Install

```bash
npm ci
npm --prefix functions ci
```

## Run

**Demo.** Sample data in memory. Nothing is saved and no AI is called.

```bash
npm run dev
```

Open the address Vite prints (usually http://localhost:5173). This is the default when `VITE_USE_FIRESTORE` is not `true`.

**Local mode.** No Firebase. Messages stay on the machine; only the AI provider you choose receives them. See [docs/LOCAL.md](docs/LOCAL.md).

```bash
npm run local      # no window: prints a private http://127.0.0.1:4517/ui-login?key=… link
npm run desktop    # Electron window (needs a display)
```

Bots use `http://127.0.0.1:4517/mcp`. `npm run desktop` is the app documented for macOS. The same command starts Electron on Linux.

**Hosted Firebase.** Full steps are in [docs/SETUP.md](docs/SETUP.md): a Blaze project, the Firebase CLI, `.env.local` with `VITE_USE_FIRESTORE=true`, `functions/.env`, and the AI key stored with `firebase functions:secrets:set AI_API_KEY`. Then:

```bash
npm run build
firebase deploy
```

`firebase.json` runs `npm --prefix functions run build` before deploying functions. Those `firebase` commands need your own project. They are outside CI. With `VITE_USE_EMULATOR=true`, the web app calls the Functions emulator on `127.0.0.1:5001`.

## Test

```bash
npm test                      # Vitest, src/**/*.test.ts
npm --prefix functions test   # tsc, then node:test on the compiled functions tests
npm run test:local            # local:build, node:test local/test/*.test.mjs, tsc -p local/tsconfig.json
npm run test:release          # packaging and site-download unit tests
npm run test:all              # the four commands above, in that order
```

## Lint and build

This repo has no ESLint or Prettier script. Typecheck runs inside the commands below. GitHub Actions workflow files are linted with actionlint in the `repo-config` job.

```bash
npm run build                     # tsc --noEmit && vite build
npm --prefix functions run build  # tsc into functions/lib
```

## CI

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every pull request, on Node 22.

Job `test`:

```bash
npm ci
npm --prefix functions ci
npm run test:all
npm run build
```

Job `repo-config`:

```bash
node --test .github/scripts/*.test.mjs
python3 -m venv /tmp/repo-config-venv
/tmp/repo-config-venv/bin/pip install --disable-pip-version-check pyyaml==6.0.2
/tmp/repo-config-venv/bin/python .github/scripts/validate_config.py
bash .github/scripts/install-actionlint.sh /tmp/actionlint && /tmp/actionlint -color
```

[`.github/workflows/site.yml`](.github/workflows/site.yml) also runs on pull requests:

```bash
node .github/scripts/check-site.mjs
```

Desktop archives are built by [`.github/workflows/desktop-release.yml`](.github/workflows/desktop-release.yml). A push to `main` that passes `test` and `repo-config` refreshes the `nightly` pre-release. A `v*` tag publishes a stable release. A manual run on `main` builds artifacts only. Pull requests cover that logic through `npm run test:release`. See [docs/RELEASING.md](docs/RELEASING.md).

## Code style

- TypeScript with `strict: true`. Leave `any` only with a reason written next to it.
- ESM (`"type": "module"`). Under `functions/`, import local modules with a `.js` suffix (`NodeNext`).
- Keep decisions in pure functions and test them next to the code. React components and Firebase adapters stay thin.
- Tests in `src/` use Vitest (`describe` / `it` / `expect`). Tests in `functions/` and `local/` use `node:test` and `node:assert/strict`.
- Match the surrounding file: double quotes, semicolons, and no drive-by reformatting.
- Interface copy and code comments are French. Issues, pull requests, and contributor docs are English. Leave the French UI alone unless the task is a translation.
- Add a dependency only when the pull request explains why.

## Security

- Never commit a secret. Git ignores `.env`, `.env.*` (`.env.example` stays), `.secret.local`, `.firebaserc`, and `.mcp.json`. Keep keys, tokens, project ids, and personal data out of commits, issues, pull requests, and room messages. `containsSecret` in `functions/src/guards.ts` refuses bot text that looks like a key.
- Do not run an unsafe regular expression on user input. A pattern that can backtrack must not see a header, a message, or any other untrusted string. Bearer tokens are parsed in linear time by `bearerToken` in `functions/src/oauthCore.ts` (a `/^Bearer\s+(.+)$/i` match was slow on a long run of spaces). Escape a user-controlled string before it goes into `new RegExp` (`mentionsName` in `functions/src/engine.ts`). Accept an identifier only when it matches a fixed anchored pattern, then interpolate it (`FIELD` in `local/server/db.ts`).
- Keep an approval card on every risky bot action: merge, deploy, connect a bot, or start a session. That card is a message with `kind: "proposal"`. A human validates, edits, or rejects it (`ProposalCard` in `src/components/Chat.tsx`). A bot, and the orchestrator's AI, must not perform the action or approve the card.
- Client-facing errors must omit the provider's raw response and any secret. Report a vulnerability in private, as [SECURITY.md](SECURITY.md) describes.

## Contributing

- Write issues, pull requests, and documentation in English.
- License is Apache-2.0. Contributions are accepted under that license. The copyright line is in [NOTICE](NOTICE).
- Keep each pull request small and on one subject. Link the issue. When the pull request finishes that issue, put `Closes #N` on its own line.
- Do not copy AGPL or other copyleft code into this repo. MIT, Apache-2.0, and BSD code may be included only with attribution added to `NOTICE`.
- Run `npm run test:all` and `npm run build` before opening the pull request, and say what you ran. Further process: [CONTRIBUTING.md](CONTRIBUTING.md) and [GOVERNANCE.md](GOVERNANCE.md).
