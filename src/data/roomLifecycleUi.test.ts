import { describe, expect, it } from "vitest";
import { roomLifecycleUi } from "./roomLifecycleUi";

describe("roomLifecycleUi", () => {
  it("returns English and French confirmation copy", () => {
    expect(roomLifecycleUi("en").archivesHeading).toBe("ARCHIVES");
    expect(roomLifecycleUi("en").archivedTag).toBe("archived");
    expect(roomLifecycleUi("en").archiveConfirm("Lab")).toContain("Lab");
    expect(roomLifecycleUi("fr").archivedTag).toBe("archivé");
    expect(roomLifecycleUi("fr").deleteAction).toMatch(/définitivement/i);
    expect(roomLifecycleUi("fr").composerDisabled).toMatch(/archivé/i);
  });
});
