import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";
import type { BusyInputMode } from "../types";

const interrupt = httpsCallable<{ roomId: string }, { ok: true; skipped: boolean }>(functions, "interruptRoom");

const sendWhileBusy = httpsCallable<
  { roomId: string; mode: "queue" | "steer"; text: string; targets?: string[]; threadId?: string },
  { ok: true; action: "queued" | "steer"; id: string; mode: BusyInputMode; fallback: boolean; reason: string | null }
>(functions, "sendWhileBusy");

/** Server-side interrupt: bump epoch, return the floor, post the system note, clear queue/steers. */
export function interruptRoomRemote(roomId: string) {
  return interrupt({ roomId }).then((res) => res.data);
}

/** Queue or steer while a bot holds the floor. Clients never write turn.* themselves. */
export function sendWhileBusyRemote(
  roomId: string,
  input: { mode: "queue" | "steer"; text: string; targets?: string[]; threadId?: string },
) {
  return sendWhileBusy({ roomId, ...input }).then((res) => res.data);
}
