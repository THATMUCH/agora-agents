import { describe, expect, it } from "vitest";
import { cleanContext } from "./roomContext";
import { cleanSkill } from "./skills";
import { containsSecret } from "../../functions/src/guards.js";
import { writeNote, emptyBoard } from "./sharedBoard";
import {
  MAX_SETUP_BYTES,
  parseRoomSetup,
  setupGrantsNoExtraPermissions,
  stringifyRoomSetup,
} from "./roomSetup";
import {
  ROOM_TEMPLATE_IDS,
  ROOM_TEMPLATE_META,
  allRoomTemplates,
  assertTemplatesValid,
  roomTemplate,
} from "./roomTemplates";
import { SUPPORTED_LANGUAGES } from "./uiLanguage";

describe("built-in room templates", () => {
  it("exposes at least three templates with English and French metadata", () => {
    expect(ROOM_TEMPLATE_IDS.length).toBeGreaterThanOrEqual(3);
    expect(ROOM_TEMPLATE_META).toHaveLength(ROOM_TEMPLATE_IDS.length);
    for (const meta of ROOM_TEMPLATE_META) {
      expect(meta.title.en.trim().length).toBeGreaterThan(0);
      expect(meta.title.fr.trim().length).toBeGreaterThan(0);
      expect(meta.blurb.en.trim().length).toBeGreaterThan(0);
      expect(meta.blurb.fr.trim().length).toBeGreaterThan(0);
      expect(meta.title.en).not.toBe(meta.title.fr);
    }
  });

  it("passes the same validation as a hand-made room for every language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      assertTemplatesValid(language);
      for (const { id, setup } of allRoomTemplates(language)) {
        const parsed = parseRoomSetup(stringifyRoomSetup(setup));
        expect(parsed.ok, `${id}/${language}`).toBe(true);
        if (!parsed.ok) continue;

        const context = cleanContext(
          { objective: setup.objective, rules: setup.rules, roles: Object.fromEntries(setup.roles.map((r) => [r.id, r.label])) },
          1,
          "human",
        );
        expect(context.objective.length).toBeGreaterThan(0);
        expect(context.rules.length).toBeGreaterThan(0);
        expect(Object.keys(context.roles).length).toBe(setup.roles.length);

        for (const skill of setup.skills) {
          const clean = cleanSkill({ name: skill.name, description: skill.description, owner: "human" });
          expect(clean, `${id}/${skill.name}`).not.toBeNull();
        }

        const note = writeNote(emptyBoard(), { text: setup.note, expectedVersion: 0, by: "human", now: 1 });
        expect(note.ok, `${id}/${language} note`).toBe(true);

        for (const text of [setup.objective, setup.note, ...setup.rules, ...setup.skills.flatMap((s) => [s.name, s.description])]) {
          expect(containsSecret(text)).toBe(false);
        }

        expect(setupGrantsNoExtraPermissions(setup)).toBe(true);
        expect(new TextEncoder().encode(stringifyRoomSetup(setup)).length).toBeLessThanOrEqual(MAX_SETUP_BYTES);
        expect(roomTemplate(id, language).name).toBe(setup.name);
      }
    }
  });

  it("keeps English and French copies distinct for the same template id", () => {
    for (const id of ROOM_TEMPLATE_IDS) {
      const en = roomTemplate(id, "en");
      const fr = roomTemplate(id, "fr");
      expect(en.objective).not.toBe(fr.objective);
      expect(en.roles[0]?.label).not.toBe(fr.roles[0]?.label);
    }
  });
});
