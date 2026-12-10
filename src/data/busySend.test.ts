import { describe, expect, it } from "vitest";
import { busySendErrorMessage, busySendFailureAction } from "./busySend";

describe("busySendFailureAction", () => {
  it("falls back to a normal text create only for not-busy", () => {
    expect(
      busySendFailureAction({ code: "functions/failed-precondition", details: { reason: "not-busy" }, message: "The room is no longer busy" }),
    ).toBe("post-text");
  });

  it("surfaces queue-full / steer-full / archived instead of interrupting", () => {
    expect(
      busySendFailureAction({
        code: "functions/resource-exhausted",
        details: { reason: "queue-full" },
        message: "Queue full (3 messages max).",
      }),
    ).toBe("surface");
    expect(
      busySendFailureAction({
        code: "functions/resource-exhausted",
        details: { reason: "steer-full" },
        message: "Too many notes",
      }),
    ).toBe("surface");
    expect(
      busySendFailureAction({
        code: "functions/failed-precondition",
        details: { reason: "archived" },
        message: "This room is archived.",
      }),
    ).toBe("surface");
    // Legacy: failed-precondition without reason must not interrupt.
    expect(busySendFailureAction({ code: "functions/failed-precondition", message: "Queue full" })).toBe("surface");
  });

  it("exposes the callable error message for the composer", () => {
    expect(busySendErrorMessage({ message: "Queue full (3 messages max). Wait for a reply, or replace the running turn." })).toBe(
      "Queue full (3 messages max). Wait for a reply, or replace the running turn.",
    );
    expect(busySendErrorMessage(new Error("Too many notes (5 max)."))).toBe("Too many notes (5 max).");
  });
});
