/**
 * Outbound Telegram notifications when a bot opens an approval or question.
 * Failures never block the pending insert. Tokens are never logged.
 */
import { botCryptoKey, readBotCryptoSecret } from "../botSecrets.js";
import { adminDb } from "../admin.js";
import { isRoomArchived } from "../roomsLifecycle.js";
import { asRoomBridge } from "./model.js";
import { allowBridgeOutbound } from "./rateLimit.js";
import { readBridgePayload } from "./secrets.js";
import { sendTelegramMessage } from "./telegram.js";

export type NotifyKind = "approval" | "question";

export interface NotifyPendingInput {
  kind: NotifyKind;
  roomId: string;
  agentName: string;
  title: string;
  summary?: string;
  /** When kind is approval and action is command, never suggest approving from Telegram. */
  actionKind?: string;
  expiresAt: number;
}

/** Pure formatter — used by tests and by the live sender. */
export function formatPendingNotice(input: NotifyPendingInput, roomName: string, now: number): string {
  const minutes = Math.max(1, Math.round((input.expiresAt - now) / 60_000));
  const head = input.kind === "approval" ? "Approval needed" : "Question from a bot";
  const lines = [
    `Agora · ${roomName}`,
    `${head} · ${input.agentName}`,
    input.title.slice(0, 400),
  ];
  if (input.summary) lines.push(input.summary.slice(0, 600));
  lines.push(`Expires in ~${minutes} min.`);
  if (input.kind === "approval" && input.actionKind === "command") {
    lines.push("Terminal commands can only be approved in the Agora desktop panel — not from Telegram.");
  } else {
    lines.push("Open the Agora room to answer. Approving from Telegram is not available yet.");
  }
  return lines.join("\n");
}

/**
 * Best-effort notify. Skips when the bridge is off, archived, rate-limited, or
 * missing credentials. Never throws to the caller.
 */
export async function notifyBridgePending(input: NotifyPendingInput, now = Date.now()): Promise<void> {
  try {
    if (!allowBridgeOutbound(input.roomId, now)) return;
    const snap = await adminDb().doc(`rooms/${input.roomId}`).get();
    const data = snap.data() as Record<string, unknown> | undefined;
    if (!snap.exists || !data || isRoomArchived(data)) return;
    const bridge = asRoomBridge(data.bridge);
    if (!bridge?.enabled || !bridge.hasToken || !bridge.chatId) return;
    if (input.kind === "approval" && !bridge.notifyApprovals) return;
    if (input.kind === "question" && !bridge.notifyQuestions) return;

    const cryptoKey = readBotCryptoSecret() || botCryptoKey();
    const payload = await readBridgePayload(input.roomId, cryptoKey);
    if (!payload) return;

    const roomName = typeof data.name === "string" && data.name.trim() ? data.name.trim().slice(0, 80) : input.roomId;
    const text = formatPendingNotice(input, roomName, now);
    await sendTelegramMessage(payload.botToken, bridge.chatId, text);
  } catch {
    // Swallow: a notify failure must not fail request_approval / ask_human.
  }
}
