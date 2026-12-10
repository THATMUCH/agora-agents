import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";

const interrupt = httpsCallable<{ roomId: string }, { ok: true; skipped: boolean }>(functions, "interruptRoom");

/** Server-side interrupt: bump epoch, return the floor, post the system note. */
export function interruptRoomRemote(roomId: string) {
  return interrupt({ roomId }).then((res) => res.data);
}
