// Identités et jetons des bots que l'application branche elle-même (pas à pas) : sans terminal ni page d'autorisation,
// le clic de l'utilisateur dans l'application vaut autorisation.
import { assertCanAdmit } from "../../functions/src/admission/guard.js";
import { OAuthError, issueTokens, sha256, slugify, upsertBot, type BotRecord, type OAuthStore } from "../../functions/src/oauthCore.js";
import type { DocDb } from "./db.js";
import { LOCAL_UID } from "./uiApi.js";

/** `session` : jeton d'une écoute lancée par l'application, révoqué à l'arrêt. `distant` : bot qui passe par Internet. */
export type AgentUse = "session" | "distant";

export interface IssuedAgent {
  botId: string;
  name: string;
  token: string;
}

const isRemote = (bot: BotRecord) => (bot as BotRecord & { remote?: boolean }).remote === true;

export class Agents {
  constructor(
    private db: DocDb,
    private store: OAuthStore,
  ) {}

  /**
   * Un jeton pour le bot de ce nom (créé au besoin ; un bot existant garde son identité et son historique).
   * Un bot reste soit local, soit distant : un jeton qui circule sur Internet n'ouvre jamais l'identité d'un bot local.
   */
  async issue(rawName: string, role: string, use: AgentUse): Promise<IssuedAgent> {
    const name = rawName.trim().replace(/\s+/g, " ").slice(0, 40);
    const slug = slugify(name);
    if (slug.length < 2) throw new OAuthError("invalid_request", "Le nom du bot doit contenir au moins 2 lettres ou chiffres.");
    const existing = (await this.store.listBots(LOCAL_UID)).find((b) => slugify(b.name) === slug);
    if (existing && use === "distant" && !isRemote(existing)) throw new OAuthError("invalid_request", `Un bot de cet ordinateur s'appelle déjà « ${existing.name} » : choisis un autre nom.`);
    if (existing && use === "session" && isRemote(existing)) throw new OAuthError("invalid_request", `« ${existing.name} » est un bot distant : choisis un autre nom.`);
    const bot = existing ?? (await this.admitNew(name, role));
    const subtitle = role.trim().slice(0, 60);
    await this.db.doc(`bots/${bot.id}`).update({ ...(subtitle ? { subtitle } : {}), ...(use === "distant" ? { remote: true } : {}) });
    // Nouveau jeton distant : les précédents ne valent plus rien.
    if (use === "distant") await this.revokeWhere("botId", bot.id);
    const { access } = await issueTokens(this.store, bot.id, LOCAL_UID, null, Date.now(), false);
    await this.db.doc(`oauth_tokens/${sha256(access)}`).update({ use });
    return { botId: bot.id, name: bot.name, token: access };
  }

  /** New bots count toward the admission limit. An existing name does not, and a rejected name does not either. */
  private admitNew(name: string, role: string): Promise<BotRecord> {
    return upsertBot(this.store, LOCAL_UID, name, role, Date.now(), (uid) => assertCanAdmit("bot", uid, Date.now()));
  }

  async revoke(token: string): Promise<void> {
    await this.db.doc(`oauth_tokens/${sha256(token)}`).delete();
  }

  /** Au démarrage : les jetons d'écoute d'une application fermée brutalement sont retirés. */
  async revokeSessions(): Promise<void> {
    await this.revokeWhere("use", "session");
  }

  /** Les bots distants préparés, pour les lister dans la fenêtre. */
  async remoteBots(): Promise<{ botId: string; name: string; role: string }[]> {
    return (await this.store.listBots(LOCAL_UID)).filter(isRemote).map((b) => ({ botId: b.id, name: b.name, role: b.subtitle }));
  }

  /** Les bots de cet ordinateur : les seuls qui peuvent proposer des commandes. */
  async localBots(): Promise<{ id: string; name: string }[]> {
    return (await this.store.listBots(LOCAL_UID)).filter((b) => !isRemote(b)).map((b) => ({ id: b.id, name: b.name }));
  }

  async isRemote(botId: string): Promise<boolean> {
    const bot = await this.store.getBot(botId);
    return !!bot && isRemote(bot);
  }

  private async revokeWhere(field: string, value: string) {
    const found = await this.db.collection("oauth_tokens").where(field, "==", value).get();
    const batch = this.db.batch();
    found.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}
