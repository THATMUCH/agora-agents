import { describe, expect, it } from "vitest";
import { messageForPostFailure } from "./postFailure";

describe("messageForPostFailure", () => {
  it("maps permission-denied to a clock-skew sentence", () => {
    expect(messageForPostFailure({ code: "permission-denied" }, "en")).toMatch(/clock/i);
    expect(messageForPostFailure({ code: "permission-denied" }, "fr")).toMatch(/horloge/i);
  });

  it("falls back to the usual user error sentence otherwise", () => {
    expect(messageForPostFailure({ code: "unavailable" }, "en")).toMatch(/unreachable/i);
  });
});
