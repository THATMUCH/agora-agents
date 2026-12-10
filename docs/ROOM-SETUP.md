# Room setup files and templates

A **room setup** is a reusable description of a room: objective, rules, role slots, skills, the shared note, and routine definitions. It is not a dump of a live room. Messages, memory, approvals, member ids, API keys, tokens and webhook secrets never appear in the file.

Built-in **templates** ship in the repository (`src/data/roomTemplates.ts`). The creation dialog can start from a template or from an imported file. Both paths create a **new** room (admission limits apply — see [ADMISSION.md](ADMISSION.md)). They never overwrite an existing room.

## File format

JSON only (UTF-8). Maximum size: 64 KiB.

```json
{
  "format": "agora-room-setup",
  "version": 1,
  "name": "code-review",
  "description": "Review a change before merge",
  "tag": "review",
  "objective": "Review the proposed change…",
  "rules": ["A human decides merge; bots only recommend."],
  "roles": [
    { "id": "author", "label": "Author", "description": "Explains the change." },
    { "id": "reviewer", "label": "Reviewer" }
  ],
  "skills": [
    {
      "name": "Diff summary",
      "description": "Summarises a pull request.",
      "ownerRole": "reviewer"
    }
  ],
  "note": "Put the PR link here (no credentials in the URL).",
  "routines": [
    {
      "name": "Morning review ping",
      "prompt": "Summarise open review findings.",
      "botRole": "reviewer",
      "trigger": { "type": "schedule", "cron": "0 9 * * 1-5", "timezone": "UTC" }
    }
  ]
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `format` | yes | Always `agora-room-setup` |
| `version` | yes | `1` |
| `name` | no | Suggested room name; the human may override |
| `description` / `tag` | no | Room meta (same bounds as the app) |
| `objective` | yes | Max 500 characters |
| `rules` | yes | Up to 10 strings, 200 characters each |
| `roles` | yes | Up to 20 slots; `id` is `^[a-z][a-z0-9_-]{0,31}$` |
| `skills` | yes | Up to 50; `ownerRole` is a role `id` or `human` |
| `note` | yes | Shared note text, max 8000 characters |
| `routines` | yes | Up to 20; schedule or webhook **without** a secret |

### What is refused

Import runs a strict schema check (no code execution):

- Unknown `format` / `version`, malformed JSON, or a file over 64 KiB
- Any forbidden key (`secret`, `apiKey`, `token`, `ownerUid`, `messages`, `memory`, `approvals`, `command`, `cwd`, `webhookUrl`, …)
- Text that matches the existing `containsSecret` guard
- Role / skill / routine references that do not resolve
- A suggested `name` that already exists on the account (import always creates a **new** room)

Webhook routines may appear in a file so people can share the shape of the trigger. Import **lists** them in the preview and does **not** create them: a human must add a secret later in the Routines panel. Schedule routines are created only when the role is mapped to a bot **and** the human checks the consent box after reading each full prompt. The preview shows every rule, skill (name and description), the shared note, and each schedule routine (name, role → bot, cron, timezone, full prompt). A warning states that imported text is injected into bot context and that routines run unattended.

### Export

From the **Contexte** tab, **Exporter la configuration** downloads a setup JSON. Live bot ids become abstract role slots (from the role label). Webhook secrets and webhook URLs are dropped. The export path fails if a field looks like a secret.

## Templates

| Id | English | French |
| --- | --- | --- |
| `code-review` | Code review | Revue de code |
| `research-summary` | Research and summary | Recherche et synthèse |
| `decision-approvals` | Decision with approvals | Décision avec validations |

Each template exists in English and French. Applying a template never enables terminal commands or tool approvals; the human turns those on later ([TERMINAL.md](TERMINAL.md), [APPROVALS.md](APPROVALS.md)).

### Adding a template

1. Add a `TemplateBody` for `en` and `fr` in `src/data/roomTemplates.ts`.
2. Register the id in `BODIES` and `ROOM_TEMPLATE_META`.
3. Run `npm test` — `roomTemplates.test.ts` checks every template with the same parser and cleaners as a hand-made room.
4. Keep copy free of secrets. Do not grant permissions in the template.

## Modes

| Mode | Create from template / import | Export |
| --- | --- | --- |
| Demo | Creates another in-memory room and applies the setup | Yes |
| Local (SQLite / Electron) | `createRoom` callable, then apply (admission counted) | Yes |
| Hosted Firebase | Same as local | Yes |

Code: `src/data/roomSetup.ts`, `src/data/roomTemplates.ts`, UI in `CreateRoomDialog` and `RoomContextView`.
