import { describe, expect, it } from "vitest";
import { botAgent, ORCHESTRATOR } from "./agents";
import { emptyContext } from "./roomContext";
import {
  FORBIDDEN_SETUP_KEYS,
  MAX_SETUP_BYTES,
  applyRoomSetupToStore,
  exportRoomSetup,
  findForbiddenKey,
  parseRoomSetup,
  previewRoomSetup,
  setupFileName,
  setupGrantsNoExtraPermissions,
  stringifyRoomSetup,
  type RoomSetup,
} from "./roomSetup";
import { MemoryRoomStore } from "./store";

const BASE: RoomSetup = {
  format: "agora-room-setup",
  version: 1,
  name: "demo-setup",
  objective: "Ship a safe change.",
  rules: ["A human approves merges.", "Never paste a key or token in the room."],
  roles: [
    { id: "author", label: "Author" },
    { id: "reviewer", label: "Reviewer" },
  ],
  skills: [{ name: "Diff summary", description: "Summarise a PR.", ownerRole: "reviewer" }],
  note: "PR under review.",
  routines: [
    {
      name: "Morning ping",
      prompt: "List open findings.",
      botRole: "reviewer",
      trigger: { type: "schedule", cron: "0 9 * * 1-5", timezone: "UTC" },
    },
  ],
};

describe("parseRoomSetup", () => {
  it("accepts a valid setup and builds a preview", () => {
    const parsed = parseRoomSetup(JSON.stringify(BASE));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const preview = previewRoomSetup(parsed.setup);
    expect(preview.summary.some((line) => line.includes("Roles:"))).toBe(true);
    expect(preview.rules).toEqual(BASE.rules);
    expect(preview.skills.map((s) => s.name)).toEqual(["Diff summary"]);
    expect(preview.skills[0]?.description).toBe("Summarise a PR.");
    expect(preview.note).toBe(BASE.note);
    expect(preview.scheduleRoutines).toHaveLength(1);
    expect(preview.scheduleRoutines[0]?.prompt).toBe("List open findings.");
    expect(preview.scheduleRoutines[0]?.trigger).toEqual({ type: "schedule", cron: "0 9 * * 1-5", timezone: "UTC" });
    expect(preview.webhookRoutines).toHaveLength(0);
  });

  it("rejects malformed JSON, wrong format, and oversized files", () => {
    expect(parseRoomSetup("{").ok).toBe(false);
    expect(parseRoomSetup(JSON.stringify({ ...BASE, format: "other" })).ok).toBe(false);
    expect(parseRoomSetup(JSON.stringify({ ...BASE, version: 99 })).ok).toBe(false);
    expect(parseRoomSetup("{}", { byteLength: MAX_SETUP_BYTES + 1 }).ok).toBe(false);
    const huge = JSON.stringify({ ...BASE, note: "x".repeat(MAX_SETUP_BYTES) });
    expect(parseRoomSetup(huge).ok).toBe(false);
  });

  it("rejects forbidden keys, secrets, and unknown role references", () => {
    expect(parseRoomSetup(JSON.stringify({ ...BASE, secret: "hunter2-hunter2-xx" })).ok).toBe(false);
    expect(parseRoomSetup(JSON.stringify({ ...BASE, apiKey: "sk-abcdefghijklmnopqrstuv" })).ok).toBe(false);
    expect(
      parseRoomSetup(
        JSON.stringify({
          ...BASE,
          routines: [
            {
              name: "hook",
              prompt: "Run.",
              botRole: "reviewer",
              trigger: { type: "webhook", provider: "github", secret: "a".repeat(20) },
            },
          ],
        }),
      ).ok,
    ).toBe(false);
    expect(parseRoomSetup(JSON.stringify({ ...BASE, objective: "Use sk-abcdefghijklmnopqrstuv now" })).ok).toBe(false);
    expect(parseRoomSetup(JSON.stringify({ ...BASE, note: "aws AKIAIOSFODNN7EXAMPLE in the note" })).ok).toBe(false);
    expect(
      parseRoomSetup(JSON.stringify({ ...BASE, skills: [{ name: "X", description: "Y", ownerRole: "missing" }] })).ok,
    ).toBe(false);
  });

  it("refuses a suggested name that already exists (import cannot overwrite)", () => {
    const parsed = parseRoomSetup(JSON.stringify(BASE), { existingRoomNames: ["Demo-Setup"] });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error.toLowerCase()).toMatch(/already exists|new room/);
  });
});

describe("exportRoomSetup", () => {
  it("exports only whitelisted fields and never member ids, secrets or webhook URLs", () => {
    const agents = [
      botAgent("bot_abc123", { name: "Atlas", initials: "A", color: "#2a9d6f" }),
      botAgent("bot_def456", { name: "Nova", initials: "N", color: "#1f8fc7" }),
      ORCHESTRATOR,
    ];
    const exported = exportRoomSetup({
      name: "mobile-app",
      description: "Ship v1",
      tag: "app",
      context: {
        ...emptyContext(),
        objective: "Ship v1.",
        rules: ["Tests pass before merge."],
        roles: { bot_abc123: "API", bot_def456: "Screens" },
      },
      skills: [
        { id: "s1", name: "Release", description: "Checklist", owner: "bot_abc123", ts: 1 },
        { id: "s2", name: "UI", description: "Screens", owner: "human", ts: 2 },
      ],
      note: "Sign-in first.",
      agents,
      routines: [
        {
          id: "r1",
          name: "Standup",
          roomId: "room1",
          botId: "bot_abc123",
          prompt: "Status please.",
          enabled: true,
          triggerType: "schedule",
          cron: "0 9 * * 1-5",
          timezone: "UTC",
          createdAt: 1,
        },
        {
          id: "r2",
          name: "GH",
          roomId: "room1",
          botId: "bot_def456",
          prompt: "Handle event.",
          enabled: true,
          triggerType: "webhook",
          provider: "github",
          match: 'event == "push"',
          createdAt: 1,
          webhookUrl: "https://example.com/routines/hook/r2",
        },
      ],
    });

    const json = stringifyRoomSetup(exported);
    expect(json).toContain('"format": "agora-room-setup"');
    expect(json).not.toContain("bot_abc123");
    expect(json).not.toContain("bot_def456");
    expect(json).not.toContain("webhookUrl");
    expect(json).not.toContain("room1");
    expect(json).not.toMatch(/secret/i);
    expect(findForbiddenKey(exported)).toBeNull();
    for (const key of FORBIDDEN_SETUP_KEYS) {
      expect(json.toLowerCase()).not.toContain(`"${key.toLowerCase()}"`);
    }

    // Injecting a secret into export input must fail closed.
    expect(() =>
      exportRoomSetup({
        context: { ...emptyContext(), objective: "Use sk-abcdefghijklmnopqrstuv" },
        skills: [],
        note: "",
        agents,
      }),
    ).toThrow(/secret/i);

    expect(setupFileName("Salon Général !")).toBe("agora-room-salon-general.json");
    expect(setupGrantsNoExtraPermissions(exported)).toBe(true);
  });

  it("fails the whitelist contract if a forbidden key is ever present on a setup object", () => {
    const sneaky = { ...BASE, webhookSecret: "should-not-appear" } as RoomSetup & { webhookSecret: string };
    expect(findForbiddenKey(sneaky)).toBe("webhookSecret");
    expect(setupGrantsNoExtraPermissions(sneaky)).toBe(false);
  });
});

describe("applyRoomSetupToStore", () => {
  it("fills context, skills and note without enabling commands or creating webhook secrets", async () => {
    const agents = [
      botAgent("atlas", { name: "Atlas", initials: "A", color: "#2a9d6f" }),
      botAgent("nova", { name: "Nova", initials: "N", color: "#1f8fc7" }),
      ORCHESTRATOR,
    ];
    const store = new MemoryRoomStore(agents);
    const created: string[] = [];
    const setup: RoomSetup = {
      ...BASE,
      routines: [
        ...BASE.routines,
        {
          name: "Hook",
          prompt: "On push.",
          botRole: "reviewer",
          trigger: { type: "webhook", provider: "github" },
        },
      ],
    };
    const skipped = await applyRoomSetupToStore(store, setup, { author: "atlas", reviewer: "nova" }, {
      createScheduleRoutine: async () => {
        created.push("should-not-run");
      },
    });
    expect(skipped).toEqual({ ok: true });
    expect(created).toEqual([]);

    const result = await applyRoomSetupToStore(store, setup, { author: "atlas", reviewer: "nova" }, {
      createScheduleRoutines: true,
      createScheduleRoutine: async (input) => {
        created.push(input.name);
        expect(input.botId).toBe("nova");
        expect(input.prompt).toBe("List open findings.");
      },
    });
    expect(result).toEqual({ ok: true });
    const snap = store.getSnapshot();
    expect(snap.context.objective).toBe(BASE.objective);
    expect(snap.context.roles).toEqual({ atlas: "Author", nova: "Reviewer" });
    expect(snap.skills.map((s) => s.name)).toContain("Diff summary");
    expect(snap.skills.find((s) => s.name === "Diff summary")?.owner).toBe("nova");
    expect(snap.shared.note).toBe(BASE.note);
    expect(created).toEqual(["Morning ping"]);
    expect(snap.approvals).toEqual([]);
    expect(JSON.stringify(snap)).not.toMatch(/"command"\s*:/);
  });
});
