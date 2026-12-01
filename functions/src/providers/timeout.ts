/**
 * Provider HTTP timeout. Kept under BOT_TIMEOUT_MS (90 s) so a slow reply
 * cannot expire the room turn mid-call (see issue #94).
 */
export const PROVIDER_TIMEOUT_MS = 75_000;
