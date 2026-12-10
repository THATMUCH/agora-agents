import { languageOf, type UiLanguage } from "./uiLanguage";

/**
 * Plain-language labels for approval cards (issue #135).
 * Waiting-for / decided-by lines stay short; uids are shown as given by the server.
 */

export interface ApprovalUiCopy {
  kindLabel: Record<"merge" | "deploy" | "command" | "other", string>;
  waitingFor: (who: string) => string;
  waitingForAnyone: string;
  decidedBy: (who: string, when: string) => string;
  allowHint: string;
  /** Shown when the ask was raised inside a reply thread. */
  threadHint: string;
  openThread: string;
  commandLabel: string;
  folderLabel: string;
  allow: string;
  deny: string;
  outcome: Record<"allowed" | "denied" | "expired" | "cancelled", string>;
  timeLeftMinutes: (minutes: number) => string;
  timeLeftSoon: string;
  warnings: {
    hidden: string;
    multiline: string;
    nonAscii: string;
  };
}

const EN: ApprovalUiCopy = {
  kindLabel: { merge: "Merge", deploy: "Deploy", command: "Command", other: "Action" },
  waitingFor: (who) => `Waiting for ${who}`,
  waitingForAnyone: "Waiting for a member of this room",
  decidedBy: (who, when) => `Decided by ${who} · ${when}`,
  allowHint: "Allowing gives the bot the green light; it acts on its side. The room runs nothing.",
  threadHint: "Requested in a reply thread",
  openThread: "Open thread",
  commandLabel: "Exact command",
  folderLabel: "Folder",
  allow: "Allow",
  deny: "Reject",
  outcome: {
    allowed: "✓ Request allowed",
    denied: "✗ Request rejected",
    expired: "✗ Timed out, request denied",
    cancelled: "Request withdrawn, nothing was allowed",
  },
  timeLeftMinutes: (minutes) => (minutes === 1 ? "Expires in 1 min" : `Expires in ${minutes} min`),
  timeLeftSoon: "Expires in less than a minute",
  warnings: {
    hidden: "Invisible characters, marked between ⟨ ⟩.",
    multiline: "Several lines: each can start a command.",
    nonAscii: "Non-ASCII characters: check that none imitates another.",
  },
};

const FR: ApprovalUiCopy = {
  kindLabel: { merge: "Fusion", deploy: "Déploiement", command: "Commande", other: "Action" },
  waitingFor: (who) => `En attente de ${who}`,
  waitingForAnyone: "En attente d'un membre de ce salon",
  decidedBy: (who, when) => `Tranché par ${who} · ${when}`,
  allowHint: "Valider donne le feu vert au bot, qui agit de son côté : le salon n'exécute rien.",
  threadHint: "Demandée dans un fil de réponses",
  openThread: "Ouvrir le fil",
  commandLabel: "Commande exacte",
  folderLabel: "Dossier",
  allow: "Valider",
  deny: "Refuser",
  outcome: {
    allowed: "✓ Demande validée",
    denied: "✗ Demande refusée",
    expired: "✗ Délai dépassé, demande refusée",
    cancelled: "Demande retirée, rien n'a été autorisé",
  },
  timeLeftMinutes: (minutes) => (minutes === 1 ? "Expire dans 1 min" : `Expire dans ${minutes} min`),
  timeLeftSoon: "Expire dans moins d'une minute",
  warnings: {
    hidden: "Caractères invisibles, signalés entre ⟨ ⟩.",
    multiline: "Plusieurs lignes : chacune peut lancer une commande.",
    nonAscii: "Caractères hors ASCII : vérifie qu'aucun n'en imite un autre.",
  },
};

export function approvalUi(language?: string): ApprovalUiCopy {
  const lang: UiLanguage = languageOf(language);
  return lang === "en" ? EN : FR;
}

export function approvalUiLanguages(): UiLanguage[] {
  return ["en", "fr"];
}
