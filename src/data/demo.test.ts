import { describe, expect, it } from "vitest";
import { demoStore } from "./demo";

describe("demo mode", () => {
  it("seeds a coherent room: every author, owner and role is a known participant", () => {
    const s = demoStore(1_000_000_000_000).getSnapshot();
    const ids = new Set([...s.agents.map((a) => a.id), "human"]);
    for (const m of s.messages) expect(ids.has(m.authorId)).toBe(true);
    for (const t of s.tasks) expect(ids.has(t.owner)).toBe(true);
    for (const a of s.approvals) expect(ids.has(a.agentId)).toBe(true);
    for (const k of s.skills) expect(ids.has(k.owner)).toBe(true);
    for (const id of Object.keys(s.context.roles)) expect(ids.has(id)).toBe(true);
    for (const item of s.shared.active) expect(ids.has(item.by)).toBe(true);
    for (const entry of s.shared.log) expect(ids.has(entry.by)).toBe(true);
  });
});
