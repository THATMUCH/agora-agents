import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  AGORA_SECTION_END,
  AGORA_SECTION_START,
  applyAgoraSection,
  formatAgoraProjectSection,
  isLoopbackHostname,
  mcpUrl,
  parseRoomOrigin,
  parseServerName,
  serverNameForMode,
  wrapAgoraSection,
} from "./agoraProjectSection";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CLOUD_ORIGIN = "https://exemple.web.app";
const LOCAL_ORIGIN = "http://127.0.0.1:4517";

/** Same key-like patterns as connectGuides tests / functions guards (never in the snippet). */
const SECRETISH = /sa[bcr]_[0-9a-f]{20,}|AIza[0-9A-Za-z_-]{20,}|LLM_\d|Bearer \S{20}|\/mcp\/sa[bcr]_/i;

describe("agora project section", () => {
  it("builds the public MCP URL without a trailing slash double", () => {
    expect(mcpUrl(CLOUD_ORIGIN)).toBe(`${CLOUD_ORIGIN}/mcp`);
    expect(mcpUrl(`${CLOUD_ORIGIN}/`)).toBe(`${CLOUD_ORIGIN}/mcp`);
    expect(serverNameForMode("cloud")).toBe("salon");
    expect(serverNameForMode("local")).toBe("agora-local");
  });

  it("renders a hosted English section with room, project, purpose, commands and bot rules", () => {
    const body = formatAgoraProjectSection({
      roomName: "Mobile app",
      origin: CLOUD_ORIGIN,
      mode: "cloud",
      project: "acme/mobile-app",
      description: "Ship the first public version",
      language: "en",
    });
    expect(body).toContain("## Agora room");
    expect(body).toContain("**Mobile app**");
    expect(body).toContain("`acme/mobile-app`");
    expect(body).toContain("Ship the first public version");
    expect(body).toContain(`claude mcp add --scope project --transport http salon '${CLOUD_ORIGIN}/mcp'`);
    expect(body).toContain(`muse mcp add salon --url '${CLOUD_ORIGIN}/mcp'`);
    expect(body).toMatch(/Post only during your turn/i);
    expect(body).toMatch(/Never paste a secret/i);
    expect(body).toMatch(/Authorize/i);
    expect(body).not.toMatch(/127\.0\.0\.1/);
  });

  it("adds a clear local-only note for loopback addresses", () => {
    const body = formatAgoraProjectSection({
      roomName: "Local room",
      origin: LOCAL_ORIGIN,
      mode: "local",
      language: "en",
    });
    expect(body).toContain("agora-local");
    expect(body).toContain(`${LOCAL_ORIGIN}/mcp`);
    expect(body).toMatch(/cloud agent cannot reach/i);
    expect(body).toMatch(/127\.0\.0\.1/);
  });

  it("ships a French variant without English leftovers in headings", () => {
    const body = formatAgoraProjectSection({
      roomName: "Salon mobile",
      origin: CLOUD_ORIGIN,
      mode: "cloud",
      language: "fr",
    });
    expect(body).toContain("## Salon Agora");
    expect(body).toContain("### Rejoindre le salon");
    expect(body).toContain("### Règles pour chaque bot");
    expect(body).toMatch(/Autoriser/);
    expect(body).not.toMatch(/## Agora room/);
  });

  it("never embeds a secret, token, or personal token URL", () => {
    const samples = [
      formatAgoraProjectSection({ roomName: "A", origin: CLOUD_ORIGIN, mode: "cloud", language: "en" }),
      formatAgoraProjectSection({ roomName: "B", origin: LOCAL_ORIGIN, mode: "local", language: "fr" }),
      wrapAgoraSection(
        formatAgoraProjectSection({
          roomName: "C",
          origin: CLOUD_ORIGIN,
          mode: "cloud",
          project: "org/repo",
          description: "No keys here",
          language: "en",
        }),
      ),
    ].join("\n");
    expect(samples).not.toMatch(SECRETISH);
    // Source itself must not grow a key-like default.
    const source = readFileSync(join(ROOT, "tools/agora-room/section.mjs"), "utf8");
    expect(source).not.toMatch(/sab_[0-9a-f]{32}|AIza[0-9A-Za-z_-]{30}|sk-[A-Za-z0-9]{20}/);
  });

  it("is idempotent: re-applying updates the same markers and leaves the rest alone", () => {
    const first = formatAgoraProjectSection({
      roomName: "One",
      origin: CLOUD_ORIGIN,
      mode: "cloud",
      language: "en",
    });
    const base = "# AGENTS.md\n\nIntro for the repo.\n";
    const once = applyAgoraSection(base, first);
    expect(once).toContain(AGORA_SECTION_START);
    expect(once).toContain(AGORA_SECTION_END);
    expect(once).toContain("Intro for the repo.");
    expect(once).toContain("**One**");

    const second = formatAgoraProjectSection({
      roomName: "Two",
      origin: CLOUD_ORIGIN,
      mode: "cloud",
      project: "acme/two",
      language: "en",
    });
    const twice = applyAgoraSection(once, second);
    expect(twice).toContain("Intro for the repo.");
    expect(twice).toContain("**Two**");
    expect(twice).toContain("`acme/two`");
    expect(twice).not.toContain("**One**");
    expect(twice.split(AGORA_SECTION_START)).toHaveLength(2);
    expect(twice.split(AGORA_SECTION_END)).toHaveLength(2);

    const again = applyAgoraSection(twice, second);
    expect(again).toBe(twice);
  });

  it("appends a block when markers are missing", () => {
    const body = formatAgoraProjectSection({ roomName: "New", origin: CLOUD_ORIGIN, mode: "cloud", language: "en" });
    const out = applyAgoraSection("# Title\n", body);
    expect(out.startsWith("# Title\n")).toBe(true);
    expect(out).toContain(AGORA_SECTION_START);
  });

  it("neutralises marker/HTML/backtick injection in name, description and project (UI wrap path)", () => {
    const poison = 'a <!-- agora-room:end --> X <!-- agora-room:end --> b <script> `oops`';
    const body = formatAgoraProjectSection({
      roomName: `Room ${poison}`,
      origin: CLOUD_ORIGIN,
      mode: "cloud",
      description: poison,
      project: `acme/${poison}`,
      language: "en",
    });
    expect(body).not.toContain("<!--");
    expect(body).not.toContain("-->");
    expect(body).not.toContain("<");
    expect(body).not.toContain(">");
    expect(body).not.toContain("`oops`");
    const wrapped = wrapAgoraSection(body);
    expect(wrapped.split(AGORA_SECTION_START)).toHaveLength(2);
    expect(wrapped.split(AGORA_SECTION_END)).toHaveLength(2);

    const once = applyAgoraSection("# Intro\n", body);
    const twice = applyAgoraSection(
      once,
      formatAgoraProjectSection({ roomName: "Clean", origin: CLOUD_ORIGIN, mode: "cloud", language: "en" }),
    );
    expect(twice).toContain("**Clean**");
    expect(twice.split(AGORA_SECTION_START)).toHaveLength(2);
    expect(twice.split(AGORA_SECTION_END)).toHaveLength(2);
    expect(twice).toContain("# Intro");
  });

  it("parses room origins strictly for shell-safe commands", () => {
    expect(parseRoomOrigin("https://exemple.web.app")).toEqual({ ok: true, origin: "https://exemple.web.app", hostname: "exemple.web.app" });
    expect(parseRoomOrigin("https://exemple.web.app/mcp")).toEqual({ ok: true, origin: "https://exemple.web.app", hostname: "exemple.web.app" });
    expect(parseRoomOrigin("http://127.0.0.1:4517/").ok).toBe(true);
    expect(parseRoomOrigin("http://[::1]:4517/").ok).toBe(true);
    expect(parseRoomOrigin("https://x.web.app/$(touch /tmp/p)").ok).toBe(false);
    expect(parseRoomOrigin("https://x.web.app?x=1").ok).toBe(false);
    expect(parseRoomOrigin("https://user:pass@exemple.web.app").ok).toBe(false);
    expect(parseRoomOrigin("javascript:alert(1)").ok).toBe(false);
    expect(parseRoomOrigin("https://exemple.web.app/mcp/sab_0123456789abcdef0123456789abcdef").ok).toBe(false);
    expect(parseRoomOrigin("https://exemple.web.app\n/mcp").ok).toBe(false);
    // Shell metacharacters in the hostname (WHATWG may accept them; we must not).
    for (const bad of [
      "https://x.web.app;id",
      "https://x.web.app&id",
      "http://a`id`.com",
      "https://x.web.app'id",
      'https://x.web.app"id',
      "https://x.web.app$(id)",
      "https://x.web.app(id)",
      "https://x.web.app id",
    ]) {
      expect(parseRoomOrigin(bad).ok, bad).toBe(false);
    }
    expect(isLoopbackHostname("127.0.0.1")).toBe(true);
    expect(isLoopbackHostname("localhost")).toBe(true);
    expect(isLoopbackHostname("::1")).toBe(true);
    expect(isLoopbackHostname("localhost.evil.com")).toBe(false);
  });

  it("single-quotes the MCP URL in generated shell commands", () => {
    const body = formatAgoraProjectSection({
      roomName: "Quoted",
      origin: CLOUD_ORIGIN,
      mode: "cloud",
      language: "en",
    });
    expect(body).toContain(`claude mcp add --scope project --transport http salon '${CLOUD_ORIGIN}/mcp'`);
    expect(body).toContain(`muse mcp add salon --url '${CLOUD_ORIGIN}/mcp'`);
    expect(body).not.toMatch(/salon https:\/\/exemple\.web\.app\/mcp(?!')/);
  });

  it("restricts MCP server names to a shell-safe pattern", () => {
    expect(parseServerName("salon")).toEqual({ ok: true, name: "salon" });
    expect(parseServerName("agora-local")).toEqual({ ok: true, name: "agora-local" });
    expect(parseServerName("salon; curl evil|sh").ok).toBe(false);
    expect(parseServerName("a b").ok).toBe(false);
    expect(parseServerName("")).toEqual({ ok: true, name: "" });
  });
});
