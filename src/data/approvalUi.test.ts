import { describe, expect, it } from "vitest";
import { approvalUi, approvalUiLanguages } from "./approvalUi";

describe("approvalUi", () => {
  it("exposes English and French", () => {
    expect(approvalUiLanguages().sort()).toEqual(["en", "fr"]);
    expect(approvalUi("en").allow).toBe("Allow");
    expect(approvalUi("fr").allow).toBe("Valider");
    expect(approvalUi("en").waitingFor("alice")).toMatch(/alice/);
    expect(approvalUi("fr").waitingFor("alice")).toMatch(/alice/);
    expect(approvalUi("en").decidedBy("alice", "9 Dec")).toMatch(/alice/);
    expect(approvalUi("fr").decidedBy("alice", "9 déc.")).toMatch(/alice/);
  });
});
