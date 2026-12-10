import { describe, expect, it } from "vitest";
import { shareLinkFromPath } from "./share";
import { shareUi } from "./shareUi";

describe("shareUi", () => {
  it("returns English and French copy", () => {
    expect(shareUi("en").enable).toMatch(/share link/i);
    expect(shareUi("fr").enable).toMatch(/lien/i);
    expect(shareUi("en").localOnly).toMatch(/export/i);
  });
});

describe("shareLinkFromPath", () => {
  it("joins origin and path", () => {
    expect(shareLinkFromPath("/share/shr_abc", "https://example.web.app")).toBe("https://example.web.app/share/shr_abc");
  });
});
