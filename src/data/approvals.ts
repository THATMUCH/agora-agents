import type { Message } from "../types";

/**
 * Demandes de validation déposées par les bots (outil MCP `request_approval`, `functions/src/pending`).
 * L'interface les lit dans `rooms/{salon}/approvals` ; seule la fonction serveur `resolvePending` les tranche.
 */

export type ApprovalKind = "merge" | "deploy" | "command" | "other";
export type ApprovalStatus = "pending" | "allowed" | "denied" | "cancelled";

export interface RoomApproval {
  id: string;
  agentId: string;
  agentName: string;
  title: string;
  summary: string;
  kind: ApprovalKind;
  command?: string;
  cwd?: string;
  status: ApprovalStatus;
  /** Refus faute de réponse à temps. */
  timedOut?: boolean;
  createdAt: number;
  expiresAt: number;
}

/** Ce qu'on affiche : une demande en attente dont le délai est passé est refusée, même si le serveur ne l'a pas encore écrit. */
export type ApprovalState = ApprovalStatus | "expired";

/** Nombre de demandes les plus récentes lues par l'interface. */
export const APPROVAL_WINDOW = 50;

const KINDS: readonly string[] = ["merge", "deploy", "command", "other"];
const STATUSES: readonly string[] = ["pending", "allowed", "denied", "cancelled"];

export const APPROVAL_KIND_LABEL: Record<ApprovalKind, string> = { merge: "Fusion", deploy: "Déploiement", command: "Commande", other: "Action" };

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Document lu en base → demande affichable, ou `null` s'il est incomplet : on n'affiche jamais de bouton sur un document douteux. */
export function approvalFromData(id: string, data: Record<string, unknown>): RoomApproval | null {
  const action = (data.action && typeof data.action === "object" ? data.action : {}) as Record<string, unknown>;
  const kind = text(action.kind);
  const status = text(data.status);
  const { createdAt, expiresAt } = data;
  if (!id || !KINDS.includes(kind) || !STATUSES.includes(status) || typeof createdAt !== "number" || typeof expiresAt !== "number") return null;
  const agentId = text(data.agentId);
  const title = text(data.title);
  const command = text(action.command);
  const cwd = text(action.cwd);
  if (!agentId || !title || (kind === "command" && !command)) return null;
  const decision = (data.decision && typeof data.decision === "object" ? data.decision : {}) as Record<string, unknown>;
  return {
    id,
    agentId,
    agentName: text(data.agentName) || agentId,
    title,
    summary: text(action.summary),
    kind: kind as ApprovalKind,
    ...(command ? { command } : {}),
    ...(cwd ? { cwd } : {}),
    status: status as ApprovalStatus,
    ...(decision.reason === "timeout" ? { timedOut: true } : {}),
    createdAt,
    expiresAt,
  };
}

export function approvalState(a: RoomApproval, now: number): ApprovalState {
  if (a.status === "pending") return a.expiresAt <= now ? "expired" : "pending";
  return a.status === "denied" && a.timedOut ? "expired" : a.status;
}

/** Temps restant, arrondi vers le bas pour ne jamais promettre plus que le délai réel. */
export function timeLeft(a: Pick<RoomApproval, "expiresAt">, now: number): string {
  const minutes = Math.floor((a.expiresAt - now) / 60_000);
  return minutes < 1 ? "Expire dans moins d'une minute" : `Expire dans ${minutes} min`;
}

export const APPROVAL_OUTCOME: Record<Exclude<ApprovalState, "pending">, string> = {
  allowed: "✓ Demande validée",
  denied: "✗ Demande refusée",
  expired: "✗ Délai dépassé, demande refusée",
  cancelled: "Demande retirée, rien n'a été autorisé",
};

export type ThreadEntry = { type: "message"; message: Message } | { type: "approval"; approval: RoomApproval };

/**
 * Le fil du salon : les demandes tranchées prennent place parmi les messages, à leur date de dépôt ;
 * celles en attente sont à part, pour rester sous les yeux en bas de la conversation.
 * `messagesTruncated` : seuls les derniers messages sont chargés, les traces plus anciennes qu'eux sont laissées de côté.
 */
export function buildThread(messages: Message[], approvals: RoomApproval[], now: number, messagesTruncated = false): { thread: ThreadEntry[]; waiting: RoomApproval[] } {
  const ordered = [...approvals].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const waiting = ordered.filter((a) => approvalState(a, now) === "pending");
  const oldest = messagesTruncated ? (messages[0]?.ts ?? 0) : 0;
  const done = ordered.filter((a) => approvalState(a, now) !== "pending" && a.createdAt >= oldest);
  const thread: ThreadEntry[] = [];
  let next = 0;
  for (const message of messages) {
    while (next < done.length && done[next].createdAt < message.ts) thread.push({ type: "approval", approval: done[next++] });
    thread.push({ type: "message", message });
  }
  for (const approval of done.slice(next)) thread.push({ type: "approval", approval });
  return { thread, waiting };
}

/** Un seul caractère à la fois : aucune répétition, donc aucun coût caché sur un texte écrit par un bot. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}\p{Zs}\p{Default_Ignorable_Code_Point}⠀]/u;
const ASCII = /^[\x00-\x7f]$/;

export interface TextPart {
  text: string;
  /** Signalement ajouté par l'interface à la place d'un caractère invisible. */
  mark: boolean;
}

const codePoint = (ch: string) => `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;

/**
 * Rend visible tout ce qu'un texte pourrait cacher : caractères de contrôle, de sens d'écriture (qui inversent l'ordre
 * affiché), de largeur nulle, espaces inhabituelles. `markNewlines` : pour une commande, un saut de ligne se signale aussi.
 */
export function revealText(value: string, markNewlines = false): TextPart[] {
  const parts: TextPart[] = [];
  const push = (text: string, mark: boolean) => {
    const last = parts.at(-1);
    if (last && !mark && !last.mark) last.text += text;
    else parts.push({ text, mark });
  };
  for (const ch of value) {
    if (ch === " " || (ch === "\n" && !markNewlines)) push(ch, false);
    else if (ch === "\n") {
      push("⏎", true);
      push(ch, false);
    } else if (ch === "\t") push("⇥", true);
    else if (HIDDEN.test(ch)) push(`⟨${codePoint(ch)}⟩`, true);
    else push(ch, false);
  }
  return parts;
}

/** Points à vérifier avant de valider une commande et son dossier. */
export function commandWarnings(command: string, cwd = ""): string[] {
  const all = [...command, ...cwd];
  const hidden = all.some((ch) => ch !== " " && ch !== "\n" && ch !== "\t" && HIDDEN.test(ch));
  const foreign = all.some((ch) => !ASCII.test(ch) && !HIDDEN.test(ch));
  return [
    ...(hidden ? ["Caractères invisibles, signalés entre ⟨ ⟩."] : []),
    ...(command.includes("\n") ? ["Plusieurs lignes : chacune peut lancer une commande."] : []),
    ...(foreign ? ["Caractères hors ASCII : vérifie qu'aucun n'en imite un autre."] : []),
  ];
}

/** Réponse refusée par le serveur → phrase lisible, sans détail technique. */
export function approvalErrorMessage(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? "").replace("functions/", "");
  if (code === "failed-precondition") return "Cette demande n'est plus en attente : déjà tranchée, ou délai dépassé.";
  if (code === "not-found") return "Cette demande n'existe plus.";
  if (code === "permission-denied") return "Seul un membre du salon peut répondre.";
  if (code === "unauthenticated") return "Reconnecte-toi pour répondre.";
  return "La réponse n'a pas été enregistrée. Réessaie.";
}
