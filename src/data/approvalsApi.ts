import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";
import { approvalErrorMessage } from "./approvals";

type Decision = { decision: "allow"; optionId: "approve" } | { decision: "deny" };

const resolve = httpsCallable<{ kind: "approval"; roomId: string; id: string; decision: Decision }, unknown>(functions, "resolvePending");

/** Tranche une demande. Le serveur vérifie que tu es membre du salon et que le délai court encore ; sinon, erreur lisible. */
export async function resolveApproval(roomId: string, id: string, allow: boolean): Promise<void> {
  try {
    await resolve({ kind: "approval", roomId, id, decision: allow ? { decision: "allow", optionId: "approve" } : { decision: "deny" } });
  } catch (e) {
    console.error(e);
    throw new Error(approvalErrorMessage(e));
  }
}
