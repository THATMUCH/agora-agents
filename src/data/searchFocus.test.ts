import { describe, expect, it } from "vitest";
import { clearPendingSearchFocus, setPendingSearchFocus, takePendingSearchFocus } from "./searchFocus";

describe("pending search focus", () => {
  it("survives a room switch and is consumed once", () => {
    clearPendingSearchFocus();
    setPendingSearchFocus("room-b", "msg-9");
    expect(takePendingSearchFocus("room-a")).toBeNull();
    expect(takePendingSearchFocus("room-b")).toBe("msg-9");
    expect(takePendingSearchFocus("room-b")).toBeNull();
  });
});
