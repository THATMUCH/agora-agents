import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";
import { CONTEXT_FILE } from "./sharedBoard";
import { userErrorMessage } from "./userError";

const call = httpsCallable<{ roomId: string; text: string; version: number; path: string }, { version: number; note: string }>(functions, "saveSharedNote");

/** Save context.md through the server transaction. The browser never writes the field itself. */
export async function saveSharedNoteRemote(roomId: string, text: string, version: number): Promise<{ ok: true; version: number; note: string } | { ok: false; error: string }> {
  try {
    const res = await call({ roomId, text, version, path: CONTEXT_FILE });
    return { ok: true, version: res.data.version, note: res.data.note };
  } catch (e) {
    return { ok: false, error: userErrorMessage(e) };
  }
}
