import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sendHumanMessage } from "./actions";
import { demoReplyText, demoRooms, demoStore, isDemoReply, sendDemoHumanMessage } from "./demo";
import { SUPPORTED_LANGUAGES } from "./runtimeMode";

const languages = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../site/i18n/languages.json"), "utf8"),
) as { code: string; label: string }[];

const NOW = 1_000_000_000_000;

describe("demo mode seed", () => {
  it("includes a labelled sample reply thread under Atlas", () => {
    for (const code of SUPPORTED_LANGUAGES) {
      const s = demoStore(NOW, code).getSnapshot();
      const replies = s.messages.filter((m) => m.threadId === "m3");
      expect(replies.length).toBe(2);
      expect(replies.every((m) => /\[Demo\]|\[Démo\]/i.test(m.text))).toBe(true);
      expect(s.messages.some((m) => m.id === "m3" && !m.threadId)).toBe(true);
    }
  });

  it("seeds a coherent room: every author, owner and role is a known participant", () => {
    for (const code of SUPPORTED_LANGUAGES) {
      const s = demoStore(NOW, code).getSnapshot();
      const ids = new Set([...s.agents.map((a) => a.id), "human"]);
      for (const m of s.messages) expect(ids.has(m.authorId)).toBe(true);
      for (const t of s.tasks) expect(ids.has(t.owner)).toBe(true);
      for (const a of s.approvals) expect(ids.has(a.agentId)).toBe(true);
      for (const k of s.skills) expect(ids.has(k.owner)).toBe(true);
      for (const id of Object.keys(s.context.roles)) expect(ids.has(id)).toBe(true);
      for (const item of s.shared.active) expect(ids.has(item.by)).toBe(true);
      for (const entry of s.shared.log) expect(ids.has(entry.by)).toBe(true);
    }
  });

  it("localizes seed text for every supported language", () => {
    expect(languages.map((item) => item.code).sort()).toEqual(["en", "fr"]);
    const en = demoStore(NOW, "en").getSnapshot();
    const fr = demoStore(NOW, "fr").getSnapshot();
    expect(en.context.objective).toMatch(/Ship the first public version/);
    expect(fr.context.objective).toMatch(/Livrer la première version publique/);
    expect(en.messages[0].text).not.toBe(fr.messages[0].text);
    expect(en.messages.some((m) => m.kind === "proposal")).toBe(true);
    expect(fr.approvals[0].title).toMatch(/migration/i);
    expect(demoRooms("en")[0].description).toBe("Ship the first public version");
    expect(demoRooms("fr")[0].description).toBe("Livrer la première version publique");
    for (const item of languages) {
      const room = demoRooms(item.code)[0];
      expect(room.description.trim().length).toBeGreaterThan(0);
      const snap = demoStore(NOW, item.code).getSnapshot();
      expect(snap.context.objective.trim().length).toBeGreaterThan(0);
      expect(snap.messages.length).toBeGreaterThan(0);
    }
  });

  it("falls back to French for an unknown language code", () => {
    expect(demoStore(NOW, "de").getSnapshot().context.objective).toBe(demoStore(NOW, "fr").getSnapshot().context.objective);
  });
});

describe("simulated demo reply", () => {
  it("posts a labelled orchestrator reply after a human message", () => {
    const store = demoStore(NOW, "en");
    const before = store.getSnapshot().messages.length;
    sendDemoHumanMessage(store, "  Who is next?  ", "en");
    const after = store.getSnapshot().messages;
    expect(after.length).toBe(before + 2);
    expect(after.at(-2)).toEqual(expect.objectContaining({ authorId: "human", kind: "text", text: "Who is next?" }));
    const reply = after.at(-1)!;
    expect(reply.authorId).toBe("orchestrator");
    expect(reply.kind).toBe("text");
    expect(reply.text).toBe(demoReplyText("en"));
    expect(isDemoReply(reply.text)).toBe(true);
    expect(reply.text).toMatch(/\[Demo\]/i);
  });

  it("marks the reply as a demo in every supported language", () => {
    for (const item of languages) {
      const text = demoReplyText(item.code);
      expect(text.trim().length).toBeGreaterThan(0);
      expect(isDemoReply(text)).toBe(true);
      expect(text.toLowerCase()).toMatch(/demo|démo/);
      const store = demoStore(NOW, item.code);
      sendDemoHumanMessage(store, "ping", item.code);
      expect(store.getSnapshot().messages.at(-1)?.text).toBe(text);
    }
  });

  it("ignores empty input and does not invent a reply", () => {
    const store = demoStore(NOW, "fr");
    const before = store.getSnapshot().messages.length;
    sendDemoHumanMessage(store, "   ", "fr");
    expect(store.getSnapshot().messages.length).toBe(before);
  });

  it("does not change the non-demo send path", () => {
    const store = demoStore(NOW, "en");
    const before = store.getSnapshot().messages.length;
    sendHumanMessage(store, "plain");
    expect(store.getSnapshot().messages.length).toBe(before + 1);
    expect(store.getSnapshot().messages.at(-1)?.authorId).toBe("human");
  });
});
