import { adminDb } from "./admin.js";
import type { LauncherStore, LauncherTokenRecord } from "./launcher.js";
import type { BotRecord, CodeRecord, OAuthClient, OAuthStore, TokenRecord } from "./oauthCore.js";

/**
 * Stockage Firestore. oauth_* ne sont lisibles par personne depuis le navigateur (règles : tout refusé) ;
 * seules les fonctions y accèdent. Les jetons ne sont jamais stockés en clair : on garde leur empreinte SHA-256.
 */
export function oauthStore(): OAuthStore {
  const db = adminDb();
  const clients = db.collection("oauth_clients");
  const codes = db.collection("oauth_codes");
  const tokens = db.collection("oauth_tokens");
  const bots = db.collection("bots");

  return {
    async putClient(c) {
      await clients.doc(c.clientId).set(c);
    },
    async getClient(id) {
      const d = await clients.doc(id).get();
      return d.exists ? (d.data() as OAuthClient) : null;
    },
    async putCode(hash, rec) {
      await codes.doc(hash).set(rec);
    },
    async takeCode(hash) {
      return db.runTransaction(async (tx) => {
        const ref = codes.doc(hash);
        const d = await tx.get(ref);
        if (!d.exists) return null;
        tx.delete(ref);
        return d.data() as CodeRecord;
      });
    },
    async putToken(hash, rec) {
      await tokens.doc(hash).set(rec);
    },
    async getToken(hash) {
      const d = await tokens.doc(hash).get();
      return d.exists ? (d.data() as TokenRecord) : null;
    },
    async getBot(id) {
      const d = await bots.doc(id).get();
      return d.exists ? ({ ...(d.data() as Omit<BotRecord, "id">), id: d.id } as BotRecord) : null;
    },
    async listBots(uid) {
      const snap = await bots.where("ownerUid", "==", uid).get();
      return snap.docs.map((d) => ({ ...(d.data() as Omit<BotRecord, "id">), id: d.id }) as BotRecord);
    },
    async deleteBot(id) {
      const batch = db.batch();
      const mine = await tokens.where("botId", "==", id).get();
      mine.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(bots.doc(id));
      batch.delete(db.doc(`bot_secrets/${id}`));
      await batch.commit();
    },
    async putBot(bot) {
      const { id, ...data } = bot;
      await bots.doc(id).set(data);
    },
    async updateBot(id, patch) {
      const { id: _id, ...data } = patch;
      await bots.doc(id).update(data);
    },
  };
}

/**
 * Prépare l'espace d'un compte à sa première connexion : un salon « Général » (le propriétaire d'origine
 * retrouve son ancien salon et son historique), sans rien changer ensuite. Chaque compte ne voit que ses salons.
 */
export async function ensureWorkspace(uid: string): Promise<void> {
  const db = adminDb();
  const rooms = db.collection("rooms");
  const legacyOwner = (await db.doc("config/salon").get()).data()?.ownerUid;
  if (legacyOwner === uid) {
    const general = rooms.doc("general");
    const g = await general.get();
    if (g.exists && !g.data()?.ownerUid) {
      await general.set({ ownerUid: uid, name: "Général", createdAt: Number(g.data()?.createdAt) || Date.now() }, { merge: true });
    }
  }
  const mine = await rooms.where("ownerUid", "==", uid).limit(1).get();
  if (mine.empty) {
    await rooms.add({ ownerUid: uid, name: "Général", createdAt: Date.now(), turn: { state: "idle", speakerId: null, turnsSinceHuman: 0 } });
  }
}

/** Stockage du lanceur : jetons hachés dans `launcher_tokens` (jamais lisible depuis le navigateur), plus tout le registre des bots. */
export function launcherStore(): LauncherStore {
  const db = adminDb();
  const tokens = db.collection("launcher_tokens");
  return {
    ...oauthStore(),
    async putLauncherToken(hash, rec) {
      await tokens.doc(hash).set(rec);
    },
    async getLauncherToken(hash) {
      const d = await tokens.doc(hash).get();
      return d.exists ? (d.data() as LauncherTokenRecord) : null;
    },
    async deleteLauncherTokens(uid) {
      const snap = await tokens.where("uid", "==", uid).get();
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    },
  };
}
