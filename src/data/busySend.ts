/**
 * Decide how a failed sendWhileBusy callable should be handled in the client.
 * Only "not-busy" falls back to a normal text create; queue/steer caps surface an error.
 */

export type BusySendFailureAction = "post-text" | "surface";

/** Firebase callable errors look like `functions/failed-precondition` with optional details.reason. */
export function busySendFailureAction(err: unknown): BusySendFailureAction {
  if (!err || typeof err !== "object") return "surface";
  const code = "code" in err ? String((err as { code?: unknown }).code) : "";
  const details = "details" in err ? (err as { details?: unknown }).details : undefined;
  const reason =
    details && typeof details === "object" && details !== null && "reason" in details
      ? String((details as { reason?: unknown }).reason)
      : "";
  // Only the "room no longer busy" race may fall back to a normal text create.
  if (code.includes("failed-precondition") && reason === "not-busy") return "post-text";
  return "surface";
}

export function busySendErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message;
  if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
    const msg = (err as { message: string }).message.trim();
    if (msg) return msg;
  }
  return "Could not send while busy. Try again.";
}
