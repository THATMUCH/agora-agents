import { HttpsError, onCall } from "firebase-functions/v2/https";
import { adminDb } from "./admin.js";
import { requireUser } from "./oauthHttp.js";
import { cleanSearchFilters, type SearchResult } from "./roomSearch.js";

const callableOpts = { region: "europe-west1", invoker: "public" as const, cors: true, maxInstances: 3, timeoutSeconds: 30 };

type SearchDb = {
  search?: (uid: string, filters: NonNullable<ReturnType<typeof cleanSearchFilters>>) => SearchResult;
};

/**
 * Cross-room search. Local mode uses the SQLite FTS index on DocDb.
 * Hosted Firestore has no full-text index yet: the callable reports
 * `clientLimited` so the UI searches the loaded window and shows that limit.
 */
export const searchRoomContentCall = onCall(callableOpts, async (request): Promise<SearchResult> => {
  const uid = requireUser(request);
  const filters = cleanSearchFilters((request.data ?? {}) as Record<string, unknown>);
  if (!filters) throw new HttpsError("invalid-argument", "Enter a search query.");

  const db = adminDb() as unknown as SearchDb;
  if (typeof db.search === "function") {
    return db.search(uid, filters);
  }
  return { mode: "clientLimited", hits: [] };
});
