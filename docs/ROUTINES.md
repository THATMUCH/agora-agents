# Routines

A routine runs a saved prompt in one room. It either waits for a schedule ("every weekday at 9:00") or for a signed webhook. The result is not written for the bot. The routine gives that bot the floor, once, through the same turn-taking the orchestrator already uses. The bot posts with its normal tools, then the floor comes back to you.

This works in both places the server runs:

- **On your computer.** The local server checks schedules once a minute while the app is open. The button is **Routines** in the sidebar.
- **Hosted on Firebase.** The same functions run there. Cloud Scheduler calls `routinesTick` every minute, and Hosting forwards `/routines/hook/**` to `routineWebhook`.

The in-memory demo (`npm run dev` with no Firebase) has no server, so it has no routines.

## Create one in the app

1. Open a room where the bot is a member. The bot has to be connected (seen in the last minute) when the routine fires, otherwise that occurrence is skipped and a note is left in the room.
2. Choose **Routines**.
3. Name it, pick the bot, and write the prompt. That prompt becomes the bot's instruction for the turn.
4. Choose **Horaire** (a schedule) or **Webhook**.

### Schedule

The expression is five-field cron, interpreted in the timezone you set (default `UTC`).

| Expression | Meaning |
| --- | --- |
| `0 9 * * 1-5` | Every weekday at 09:00 |
| `0 9 * * 1` | Every Monday at 09:00 |
| `*/15 * * * *` | Every 15 minutes |

The server looks about once a minute, so a schedule is not more precise than that. If the app (or the cloud function) was stopped, a missed slot still runs when it comes back **if it is less than 15 minutes late**. Older than that, it is skipped and the next future slot is kept. Set `ttlMs` on the trigger when you call `createRoutine` directly if you want a different window (between 1 second and 7 days).

**Pause** stops future runs. **Reprendre** schedules the next future slot; it does not replay what was missed. **Supprimer** deletes the routine.

### Webhook

Pick the sender, paste the signing secret (16 to 200 characters), and optionally a filter. Creating the routine shows the address once in the dialog; the list keeps showing it. The secret is stored for the server only and is never shown again. Delete the routine and create it again if you lose the secret.

```
https://<your-site>/routines/hook/<routine id>
```

On your computer that host is `http://127.0.0.1:<port>` unless you publish the server yourself.

The filter is a [CEL](https://cel.dev) expression. It can read `event`, `body`, `headers`, and `output` (the raw body). Only a boolean `true` fires. A missing field, a typo, or a non-boolean result does not fire.

```
body.action == "closed" && body.pull_request.merged
```

The prompt may contain the same expressions, for example `PR merged: ${body.pull_request.title}`. Substituted text is not scanned again, so a payload cannot inject a new `${...}`.

## Signatures

The signature is checked over the raw body, in constant time. A bad signature, an unknown address, and a delivery id we cannot read all get an empty `401`. The response does not say which check failed.

| Provider | Headers |
| --- | --- |
| GitHub | `X-Hub-Signature-256: sha256=<hex>` and `X-GitHub-Delivery` |
| Stripe | `Stripe-Signature: t=<seconds>,v1=<hex>` (every `v1` is accepted, so a rotated secret still works). Older than 5 minutes is refused. |
| Slack | `X-Slack-Signature: v0=<hex>` and `X-Slack-Request-Timestamp`. Older than 5 minutes is refused. |
| Standard | `webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64>` over `id.timestamp.body`. Older than 5 minutes is refused. |

A delivery id that was already accepted is ignored for 24 hours (`204`). GitHub has no timestamp, so the id is what stops a replay.

If the room is already in a turn, the webhook answers `503` and does not mark the delivery as done, so the sender can retry. A schedule in that situation skips that occurrence.

## What a run is allowed to do

- It counts as one bot turn. `routineHold` is set on the room, so after the bot replies the orchestrator does not hand the floor to another bot and does not ask the model for a summary or an approval card.
- The bot still posts only during its own turn (`postIfTurn`). A routine cannot write that message itself.
- It does not interrupt a turn that is already underway, including while the orchestrator is thinking.
- It does not run while the bot is offline or resting.
- The instruction is checked like any other text that would enter the room: empty text, text that is too long, and text that looks like a key or a token are refused.
- It does not call the orchestrator's model, so it does not spend the daily orchestrator budget. The bot's own tools and keys are unchanged.

Pausing, deleting, and listing are callable functions (`createRoutine`, `listRoutines`, `setRoutineEnabled`, `deleteRoutine`) limited to the signed-in owner of the room and the bot. The browser cannot read `routines` or `routineDeliveries` directly.
