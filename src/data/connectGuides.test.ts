import { describe, expect, it } from "vitest";
import { clientGuides, listeningPrompt, mcpUrl, SERVER_NAME, workPrompt } from "./connectGuides";

const URL = "https://exemple.web.app/mcp";

describe("guides de branchement", () => {
  it("l'adresse du salon est l'origine + /mcp, sans double barre", () => {
    expect(mcpUrl("https://exemple.web.app")).toBe(URL);
    expect(mcpUrl("https://exemple.web.app/")).toBe(URL);
  });

  it("chaque IA a des commandes et des étapes, et chaque commande contient l'adresse du salon", () => {
    const guides = clientGuides(URL, "salon", "fr");
    expect(guides.map((g) => g.id)).toEqual(["claude", "muse", "other"]);
    for (const g of guides) {
      expect(g.steps.length).toBeGreaterThan(1);
      expect(g.commands.some((c) => c.includes(URL))).toBe(true);
    }
    expect(guides[0].commands[0]).toBe(`claude mcp add --scope project --transport http salon ${URL}`);
    expect(guides[1].commands).toEqual([`muse mcp add salon --url ${URL}`, "muse mcp login salon"]);
    expect(guides[0].steps.join(" ")).toContain("connexion au salon");
    expect(guides[2].steps.join(" ")).toContain("lien secret");
  });

  it("ships the same commands in English with plain-language steps", () => {
    const guides = clientGuides(URL, "salon", "en");
    expect(guides[0].commands[0]).toBe(`claude mcp add --scope project --transport http salon ${URL}`);
    expect(guides[0].steps.join(" ")).toMatch(/room connection/i);
    expect(guides[0].steps.join(" ")).toMatch(/Authenticate/);
    expect(guides[0].steps.join(" ")).not.toMatch(/Sign in/);
    expect(guides[0].steps.join(" ")).not.toMatch(/[«»]/);
    expect(guides[0].steps.join(" ")).not.toMatch(/\bMCP\b/);
    expect(guides[2].label).toBe("Other AI");
    expect(guides[2].steps.join(" ")).toMatch(/secret link/i);
  });

  it("jamais de secret : ni jeton, ni clé, dans les guides ni dans le message d'écoute", () => {
    const all = JSON.stringify(clientGuides(URL)) + listeningPrompt("Claude");
    expect(all).not.toMatch(/sa[bcr]_[0-9a-f]{20}/);
    expect(all).not.toMatch(/AIza|LLM_\d|Bearer \S{20}/);
  });

  it("le message d'écoute nomme le bot, demande la boucle et rappelle les règles", () => {
    const p = listeningPrompt("  Muse Code ");
    expect(p).toContain('"Muse Code"');
    expect(p).toContain("next_turn");
    expect(p).toContain("sans clé ni jeton");
    expect(p).toContain("set_status"); // le bot dit ce qu'il fait
    expect(p).toContain("Ne termine jamais ton tour"); // sinon la session s'arrête et le bot repasse hors ligne
    expect(listeningPrompt("   ")).toContain('"mon bot"');
    expect(listeningPrompt("   ", SERVER_NAME, "en")).toContain('"my bot"');
    expect(workPrompt("Muse", SERVER_NAME, "en")).toContain("WORK session");
    expect(listeningPrompt("Muse", SERVER_NAME, "en")).toContain("Loop on the next_turn");
  });
});

describe("version locale : le serveur s'appelle « agora-local »", () => {
  it("commandes, étapes et messages visent tous ce nom, sans parler de connexion à un compte", () => {
    const url = "http://127.0.0.1:4517/mcp";
    const guides = clientGuides(url, "agora-local");
    expect(guides[0].commands[0]).toBe(`claude mcp add --scope project --transport http agora-local ${url}`);
    expect(guides[1].commands).toEqual([`muse mcp add agora-local --url ${url}`, "muse mcp login agora-local"]);
    expect(guides[0].steps.join(" ")).toContain("choisis agora-local");
    expect(guides[0].steps.join(" ")).not.toContain("connecte-toi,");
    expect(listeningPrompt("Claude", "agora-local")).toContain('salon MCP "agora-local". Boucle sur l\'outil next_turn du serveur agora-local.');
    expect(workPrompt("Claude", "agora-local")).toContain('"agora-local"');
  });
});

describe("message de travail (mode équipe)", () => {
  it("demande d'agir sur sa branche, de rapporter ses actions, et réserve fusion et déploiement à Admin", () => {
    const p = workPrompt("Muse Code");
    expect(p).toContain('"Muse Code"');
    expect(workPrompt("X")).toContain("Ne termine jamais ton tour");
    for (const mot of ["next_turn", "set_status", "TRAVAIL", "TA branche", "jamais de push sur main", "aucun déploiement", "« actions »"]) expect(p).toContain(mot);
    expect(p).not.toMatch(/sa[bcr]_[0-9a-f]{20}|AIza|LLM_\d/);
  });
});
