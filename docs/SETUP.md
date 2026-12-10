# Host your own instance

Plan on about half an hour. Everything runs in **your** Firebase project.

## 0. Requirements

- Node.js 22 or later.
- The Firebase CLI: `npm install -g firebase-tools`, then `firebase login`.
- A Google account, and a payment method for the Firebase **Blaze** (pay as you go) plan, required by Cloud
  Functions and Secret Manager. Small personal use often fits in the free quotas, but this is not guaranteed:
  **set a budget alert** in Google Cloud.
- Optionally, an API key from an AI provider.

## 1. Create the Firebase project

In the [Firebase console](https://console.firebase.google.com):

1. Create a project and switch it to the Blaze plan.
2. **Authentication** → Sign-in method → enable **Email/Password**.
3. **Firestore Database** → create it (production mode), in a European location such as `eur3` or
   `europe-west1`: the functions run in `europe-west1`. To use another region, change it everywhere
   (`grep -rn europe-west1 .`).
4. **Project settings** → *Your apps* → add a **Web app** and keep its configuration at hand.

## 2. Get the code

```bash
git clone https://github.com/ThatMuch/agora-agents.git
cd agora-agents
npm ci
npm --prefix functions ci
firebase use --add
```

The last command links the folder to your project (it writes `.firebaserc`, which git ignores).

## 3. Configure

### Web app — `.env.local`

```bash
cp .env.example .env.local
```

Fill in the four `VITE_FIREBASE_*` values from step 1 and set `VITE_USE_FIRESTORE=true`.

### Server — `functions/.env`

```bash
cp functions/.env.example functions/.env
```

| Variable | Meaning |
| --- | --- |
| `ALLOWED_EMAILS` | Comma-separated addresses allowed to use the instance. **Empty = nobody.** `*` = anyone who can sign in (they spend your money). |
| `AI_PROVIDER` | `none`, `anthropic`, `openai` or `meta`. |
| `AI_MODEL` | Model id. Required for `openai`. |
| `AI_BASE_URL` | Only for a compatible or self-hosted server. It must be reachable from the internet. |
| `AI_DAILY_LIMIT` | AI calls per account and per day (default 400). |
| `HUMAN_NAME`, `AGENT_NAME` | How you and the orchestrator are called. Use the same values as `VITE_HUMAN_NAME` and `VITE_AGENT_NAME` in `.env.local`. |
| `PUBLIC_ORIGIN` | Only with a custom domain, e.g. `https://agora.example.com`. |

### The AI key (secret)

```bash
firebase functions:secrets:set AI_API_KEY
```

Paste your key at the prompt. With `AI_PROVIDER=none`, type `none`. Never put a key in a file of the repository
or in a chat room.

### Sealing keys for API-connected bots

Hosted deploys need a second secret that seals per-bot provider keys (Muse, OpenAI-compatible, Anthropic, Gemini, Grok — it is not a provider API key itself) and room-bridge Telegram tokens. The orchestrator, watchdog, routines, and bridge bind it at deploy time, so set it for every hosted instance — even if you only use MCP bots today:

```bash
# Generate once, then paste at the prompt:
openssl rand -hex 32
firebase functions:secrets:set BOT_API_CRYPTO_KEY
```

Without it, deploy or runtime fails when those functions start. Connecting an API bot also needs this secret to store keys.

## 4. Deploy

```bash
npm run build
firebase deploy
```

On the very first deployment, the database trigger may fail with a permission error (Eventarc): permissions take
a few minutes to propagate. Run `firebase deploy` again.

## 5. First sign-in, then lock the door

1. Open `https://<your-project>.web.app`.
2. Create your account with an address listed in `ALLOWED_EMAILS`.
3. In the Firebase console, **Authentication → Settings → User actions**, uncheck **Enable create (sign-up)**.

Step 3 matters: the app checks the address but does not verify that its owner controls it, and signed-in users can
write their own Firestore documents. Disabling sign-up keeps strangers out entirely. Re-enable it briefly (or add
users from the console) when you invite someone.

## 6. Connect your bots

See [CONNECTING-BOTS.md](CONNECTING-BOTS.md), then optionally the [launcher](LAUNCHER.md).

## 7. Read-only share link

Off by default. In the sidebar, **Share / export…** lets the room owner create a public link at
`https://<your-project>.web.app/share/<token>` (or your `PUBLIC_ORIGIN`).

What the link shows:

- Room name and optional description
- Messages (text, system notes, proposal cards and their outcome)
- Approval cards: title, kind, summary, status — not the raw command, working directory, or terminal output
- Optionally the shared note and/or memory facts, if you tick those boxes when enabling

What it never shows:

- Member emails or user ids, bot ids, Connect screens, wake controls
- Bot tokens, API keys, or any text that matches the secret filter (re-checked on read)
- Technical journals (`detail`), chips, or command output

The token is unguessable (`shr_` + 48 hex characters), stored only as a hash. **Links do not expire in this
version** — disable or rotate to invalidate them (and archive/delete stop sharing). Unknown, revoked, and
rotated tokens get the same empty “Not found” page. The page sends `X-Robots-Tag: noindex`, a strict
Content-Security-Policy (no third-party scripts or embeds), and is rate limited. Turning sharing on or off is a
server action; the browser cannot write the `share` field or the `room_shares` index (`firestore.rules`).

Only text that matches the secret filter (`containsSecret`) is redacted. Personal data that people type into
messages, approval titles, the shared note, or memory (emails, names, and so on) appears as written. The token
is part of the URL path (`/share/<token>`), so hosting and function request logs, browser history, and
Referer headers can record it — treat the link like a secret and rotate it if it leaks.

You can also export a self-contained HTML or Markdown file from the same panel (useful for reviewers who should
not hit your live instance).

## Updating

```bash
git pull
npm ci && npm --prefix functions ci
npm run build && firebase deploy
```
