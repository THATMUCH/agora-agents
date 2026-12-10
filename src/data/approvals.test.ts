import { describe, expect, it } from "vitest";
import type { Message } from "../types";
import { approvalErrorMessage, approvalFromData, approvalState, buildThread, canDecideApproval, commandWarnings, revealText, timeLeft, type RoomApproval } from "./approvals";
import { MemoryRoomStore } from "./store";

const NOW = 1_000_000;
/** Même forme qu'un document écrit par `PendingBoard.requestApproval`. */
const doc = (patch: Record<string, unknown> = {}) => ({
  id: "a1",
  kind: "approval",
  roomId: "r1",
  agentId: "atlas",
  agentName: "Atlas",
  title: "Lister les fichiers",
  action: { kind: "command", summary: "Voir l'état du dépôt", command: "git status", cwd: "/work/app" },
  status: "pending",
  createdAt: NOW - 1000,
  expiresAt: NOW + 60_000,
  ...patch,
});
const approval = (patch: Partial<RoomApproval> = {}): RoomApproval => ({ ...approvalFromData("a1", doc())!, ...patch });
const message = (id: string, ts: number): Message => ({ id, authorId: "human", kind: "text", text: id, ts });
const shown = (value: string, newlines = false) => revealText(value, newlines).map((p) => p.text).join("");

describe("demandes de validation : lecture", () => {
  it("reprend la commande et le dossier exacts", () => {
    expect(approvalFromData("a1", doc())).toEqual({
      id: "a1", agentId: "atlas", agentName: "Atlas", title: "Lister les fichiers", summary: "Voir l'état du dépôt", kind: "command", command: "git status", cwd: "/work/app", status: "pending", createdAt: NOW - 1000, expiresAt: NOW + 60_000,
    });
  });

  it("écarte un document incomplet : pas de bouton sans savoir quoi valider", () => {
    expect(approvalFromData("a1", doc({ status: "maybe" }))).toBeNull();
    expect(approvalFromData("a1", doc({ expiresAt: "demain" }))).toBeNull();
    expect(approvalFromData("a1", doc({ title: "" }))).toBeNull();
    expect(approvalFromData("a1", doc({ action: { kind: "command", summary: "sans commande" } }))).toBeNull();
    expect(approvalFromData("a1", doc({ action: { kind: "format", summary: "?" } }))).toBeNull();
  });

  it("délai passé = refusée, que le serveur l'ait déjà écrit ou non", () => {
    expect(approvalState(approval(), NOW)).toBe("pending");
    expect(approvalState(approval(), NOW + 60_000)).toBe("expired");
    const written = approvalFromData("a1", doc({ status: "denied", decision: { decision: "deny", reason: "timeout" } }))!;
    expect(approvalState(written, NOW)).toBe("expired");
    expect(approvalState(approval({ status: "denied" }), NOW)).toBe("denied");
    expect(approvalState(approval({ status: "allowed" }), NOW + 90_000)).toBe("allowed");
  });

  it("annonce le temps restant sans l'arrondir au-dessus", () => {
    expect(timeLeft({ expiresAt: NOW + 299_000 }, NOW, "fr")).toBe("Expire dans 4 min");
    expect(timeLeft({ expiresAt: NOW + 59_000 }, NOW, "fr")).toBe("Expire dans moins d'une minute");
    expect(timeLeft({ expiresAt: NOW + 299_000 }, NOW, "en")).toBe("Expires in 4 min");
  });

  it("n'offre les boutons qu'aux expectedDeciders", () => {
    expect(canDecideApproval({ expectedDeciders: ["alice", "owner"] }, "alice")).toBe(true);
    expect(canDecideApproval({ expectedDeciders: ["alice", "owner"] }, "bob")).toBe(false);
    expect(canDecideApproval({}, "bob")).toBe(true);
  });
});

describe("demandes de validation : fil du salon", () => {
  it("les demandes tranchées prennent place à leur date, celles en attente restent à part", () => {
    const messages = [message("m1", 100), message("m2", 300)];
    const approvals = [
      approval({ id: "tard", status: "allowed", createdAt: 400 }),
      approval({ id: "attente", createdAt: 150, expiresAt: NOW }),
      approval({ id: "milieu", status: "denied", createdAt: 200 }),
    ];
    const { thread, waiting } = buildThread(messages, approvals, 500);
    expect(thread.map((e) => (e.type === "message" ? e.message.id : e.approval.id))).toEqual(["m1", "milieu", "m2", "tard"]);
    expect(waiting.map((a) => a.id)).toEqual(["attente"]);
  });

  it("quand les anciens messages ne sont pas chargés, leurs traces non plus ; une attente reste visible", () => {
    const approvals = [approval({ id: "vieille", status: "allowed", createdAt: 10 }), approval({ id: "attente", createdAt: 20, expiresAt: NOW })];
    const { thread, waiting } = buildThread([message("m1", 100)], approvals, 500, true);
    expect(thread).toHaveLength(1);
    expect(waiting.map((a) => a.id)).toEqual(["attente"]);
  });
});

describe("demandes de validation : rien de caché", () => {
  it("laisse un texte ordinaire tel quel", () => {
    expect(revealText("git status --short")).toEqual([{ text: "git status --short", mark: false }]);
    expect(commandWarnings("git status --short", "/work/app")).toEqual([]);
  });

  it("signale sens d'écriture inversé, largeur nulle, espaces inhabituelles et caractères de contrôle", () => {
    expect(shown("a‮b")).toBe("a⟨U+202E⟩b");
    expect(shown("r​m")).toBe("r⟨U+200B⟩m");
    expect(shown("rm -rf")).toBe("rm⟨U+00A0⟩-rf");
    expect(shown("ok\r\u001b[2K")).toBe("ok⟨U+000D⟩⟨U+001B⟩[2K");
    expect(shown("aㅤb⠀c\u{E0041}")).toBe("a⟨U+3164⟩b⟨U+2800⟩c⟨U+E0041⟩");
    expect(revealText("a​b").map((p) => p.mark)).toEqual([false, true, false]);
  });

  it("montre les sauts de ligne et tabulations d'une commande", () => {
    expect(shown("ls\nrm x\t", true)).toBe("ls⏎\nrm x⇥");
    expect(shown("ligne une\nligne deux")).toBe("ligne une\nligne deux");
  });

  it("prévient avant de valider", () => {
    expect(commandWarnings("ls\nrm x", "", "fr")).toEqual(["Plusieurs lignes : chacune peut lancer une commande."]);
    expect(commandWarnings("git​ status", "", "fr")).toEqual(["Caractères invisibles, signalés entre ⟨ ⟩."]);
    // « а » cyrillique à la place du « a » latin, dans le dossier.
    expect(commandWarnings("ls", "/work/аpp", "fr")).toEqual(["Caractères hors ASCII : vérifie qu'aucun n'en imite un autre."]);
    expect(commandWarnings("ls\nrm x", "", "en")).toEqual(["Several lines: each can start a command."]);
  });
});

describe("demandes de validation : réponse", () => {
  it("valide ou refuse une seule fois", async () => {
    const live = approval({ expiresAt: Date.now() + 60_000 });
    const store = new MemoryRoomStore([], { approvals: [live, { ...live, id: "a2" }] });
    await store.resolveApproval("a1", true);
    await store.resolveApproval("a2", false);
    expect(store.getSnapshot().approvals.map((a) => a.status)).toEqual(["allowed", "denied"]);
    await expect(store.resolveApproval("a1", false)).rejects.toThrow("pas possible pour le moment");
    expect(store.getSnapshot().approvals[0].status).toBe("allowed");
  });

  it("refuse de valider après le délai", async () => {
    const store = new MemoryRoomStore([], { approvals: [approval({ expiresAt: Date.now() - 1 })] });
    await expect(store.resolveApproval("a1", true)).rejects.toThrow("pas possible pour le moment");
    expect(store.getSnapshot().approvals[0].status).toBe("pending");
  });

  it("traduit les refus du serveur sans détail technique", () => {
    expect(approvalErrorMessage({ code: "functions/failed-precondition" })).toBe("Ce n'est pas possible pour le moment. Vérifie, puis réessaie.");
    expect(approvalErrorMessage({ code: "functions/permission-denied" })).toBe("Tu n'as pas le droit de faire ça.");
    expect(approvalErrorMessage(new Error("socket hang up"))).toBe("Ça n'a pas abouti. Réessaie.");
  });
});
