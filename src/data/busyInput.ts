/**
 * Client helpers for busy-input modes (issue #129).
 * Pure logic lives in functions/src/busyInput.ts; this file re-exports and adds UI labels.
 */
export {
  MAX_BUSY_NOTE_TEXT,
  MAX_QUEUED_HUMAN,
  MAX_STEER_NOTES,
  appendQueuedHuman,
  appendSteerNote,
  cleanQueuedHuman,
  cleanSteerNotes,
  normalizeBusyInputDefault,
  resolveBusyMode,
  turnIsBusy,
  type BusyInputMode,
  type QueuedHuman,
  type SteerNote,
} from "../../functions/src/busyInput";

/** Short labels shown in the composer while a bot is working. */
export const BUSY_MODE_LABEL: Record<import("../../functions/src/busyInput").BusyInputMode, string> = {
  interrupt: "Replace",
  queue: "Send after the reply",
  steer: "Add a note to the running bot",
};

export const BUSY_MODE_HINT: Record<import("../../functions/src/busyInput").BusyInputMode, string> = {
  interrupt: "Cancels the running reply and starts a new round.",
  queue: "Waits until the bot posts, then starts the next round (up to 3 waiting).",
  steer: "Delivers a note on the bot's next status / work note / room read (up to 5). API bots fall back to queue.",
};
