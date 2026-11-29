import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { AiError, PROVIDERS, complete, type AiSettings, type ProviderId } from "../../functions/src/ai.js";
import { AGENT_NAME } from "../../functions/src/config.js";
import { cleanSettings, DEFAULTS, isLoopback, NO_KEY } from "./providers.js";

/**
 * Chiffrement fourni par le système (trousseau macOS via Electron). Sans lui, aucune clé n'est écrite sur le disque.
 * Toujours asynchrone : le système peut afficher une demande d'autorisation, l'application ne doit pas se figer.
 */
export interface SecretBox {
  encrypt(plain: string): Promise<string>;
  decrypt(sealed: string): Promise<string>;
}

interface Saved {
  provider: ProviderId;
  /** Réglages et clé chiffrée de chaque fournisseur : en changer ne fait rien perdre. */
  providers: Partial<Record<ProviderId, { model: string; baseUrl: string; key?: string }>>;
}

/** Ce que l'écran de réglages a le droit de voir : jamais une clé, seulement « enregistrée ou non ». */
export interface SettingsView {
  agentName: string;
  provider: ProviderId;
  providers: { id: ProviderId; label: string; model: string; baseUrl: string; hasKey: boolean; needsKey: boolean }[];
  canStoreKeys: boolean;
}

export interface SettingsInput {
  provider: string;
  model?: string;
  baseUrl?: string;
  /** Vide ou absent : la clé enregistrée est conservée (tant que l'adresse du service ne change pas). */
  key?: string;
  forgetKey?: boolean;
}

const KEYCHAIN = "Le trousseau du système n'a pas répondu. Autorise l'accès puis réessaie.";

export class Settings {
  /** Clés déjà déchiffrées (en mémoire seulement), repérées par leur forme chiffrée. */
  private opened = new Map<string, string>();
  private opening = new Map<string, Promise<string>>();

  constructor(
    private file: string,
    private box: SecretBox | null,
    private env: Record<string, string | undefined> = {},
  ) {}

  private load(): Saved {
    if (!existsSync(this.file)) return { provider: "none", providers: {} };
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as Saved;
      return { provider: PROVIDERS.includes(raw.provider) ? raw.provider : "none", providers: raw.providers ?? {} };
    } catch {
      console.error("Réglages illisibles, valeurs par défaut reprises.");
      return { provider: "none", providers: {} };
    }
  }

  private of(saved: Saved, id: ProviderId) {
    return saved.providers[id] ?? { model: DEFAULTS[id].model, baseUrl: DEFAULTS[id].baseUrl };
  }

  /** Le réglage utilisé par l'orchestrateur (variables d'environnement prioritaires, pour le lancement en terminal). */
  ai(): AiSettings {
    const saved = this.load();
    if (this.env.AI_PROVIDER) return cleanSettings({ provider: this.env.AI_PROVIDER, model: this.env.AI_MODEL, baseUrl: this.env.AI_BASE_URL });
    const { model, baseUrl } = this.of(saved, saved.provider);
    return { provider: saved.provider, model, baseUrl };
  }

  /** La forme chiffrée de la clé du fournisseur actif, si elle vaut pour l'adresse utilisée. */
  private sealed(ai: AiSettings): string | undefined {
    const saved = this.load().providers[ai.provider];
    return saved?.baseUrl === ai.baseUrl ? saved.key : undefined;
  }

  private decrypt(sealed: string): Promise<string> {
    const known = this.opened.get(sealed);
    if (known !== undefined) return Promise.resolve(known);
    let pending = this.opening.get(sealed);
    if (!pending) {
      pending = this.box!.decrypt(sealed)
        .then((plain) => (this.opened.set(sealed, plain), plain))
        .finally(() => this.opening.delete(sealed));
      this.opening.set(sealed, pending);
    }
    return pending;
  }

  /** Demande au trousseau la clé du fournisseur actif. Vrai si l'orchestrateur a de quoi appeler l'IA. */
  async unlock(): Promise<boolean> {
    try {
      const sealed = this.env.AI_API_KEY ? undefined : this.sealed(this.ai());
      if (sealed && this.box) await this.decrypt(sealed);
    } catch (e) {
      console.error("Clé enregistrée illisible (trousseau refusé ?) :", (e as Error).message);
    }
    try {
      return this.key() !== "";
    } catch {
      return false;
    }
  }

  /** La clé du fournisseur actif, ou "" s'il en manque une (ou si `unlock` ne l'a pas encore obtenue). */
  key(): string {
    if (this.env.AI_API_KEY) return this.env.AI_API_KEY;
    const ai = this.ai();
    if (ai.provider === "none") return "";
    const sealed = this.sealed(ai);
    if (sealed && this.box) return this.opened.get(sealed) ?? "";
    return isLoopback(ai.baseUrl) ? NO_KEY : "";
  }

  view(): SettingsView {
    const saved = this.load();
    return {
      agentName: AGENT_NAME,
      provider: saved.provider,
      canStoreKeys: this.box !== null,
      providers: PROVIDERS.map((id) => {
        const p = this.of(saved, id);
        return { id, label: DEFAULTS[id].label, model: p.model, baseUrl: p.baseUrl, hasKey: !!saved.providers[id]?.key, needsKey: id !== "none" && !isLoopback(p.baseUrl) };
      }),
    };
  }

  /** Les réglages que donnerait cette saisie, sans rien écrire. */
  private plan(input: SettingsInput) {
    const next = cleanSettings(input);
    const saved = this.load();
    const before = saved.providers[next.provider];
    const typed = (input.key ?? "").trim();
    if (typed && /\s/.test(typed)) throw new AiError("La clé ne doit contenir aucun espace.");
    // Une clé enregistrée n'est jamais envoyée vers une autre adresse que celle pour laquelle elle a été saisie.
    const keep = !input.forgetKey && !typed && before?.baseUrl === next.baseUrl ? before?.key : undefined;
    return { next, saved, typed, keep };
  }

  async save(input: SettingsInput): Promise<SettingsView> {
    if (input.key?.trim() && !this.box) throw new AiError("Le trousseau du système est indisponible : la clé ne peut pas être enregistrée.");
    const { typed } = this.plan(input);
    const sealed = typed
      ? await this.box!.encrypt(typed).catch(() => {
          throw new AiError(KEYCHAIN);
        })
      : undefined;
    // Relu après l'attente du trousseau : on n'écrase pas un changement fait entre-temps.
    const { next, saved, keep } = this.plan(input);
    if (sealed) this.opened.set(sealed, typed);
    const key = sealed ?? keep;
    const updated: Saved = { provider: next.provider, providers: { ...saved.providers, [next.provider]: { model: next.model, baseUrl: next.baseUrl, ...(key ? { key } : {}) } } };
    writeFileSync(`${this.file}.tmp`, JSON.stringify(updated, null, 2), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    return this.view();
  }

  /** Un tout petit appel avec les réglages saisis : dit si l'IA répond. */
  async test(input: SettingsInput, send: typeof fetch = fetch): Promise<{ ok: boolean; message: string }> {
    try {
      const { next, typed, keep } = this.plan(input);
      if (next.provider === "none") return { ok: false, message: "Aucune IA choisie : rien à essayer." };
      const key =
        typed ||
        (keep && this.box
          ? await this.decrypt(keep).catch(() => {
              throw new AiError(KEYCHAIN);
            })
          : "");
      if (!key && !isLoopback(next.baseUrl)) return { ok: false, message: "Colle d'abord ta clé." };
      const answer = await complete(next, key, { instructions: "Réponds uniquement : ok", input: "test", max_output_tokens: 50 }, send);
      return answer.trim() ? { ok: true, message: "L'IA répond." } : { ok: false, message: "Le service répond, mais le texte est vide : vérifie le modèle." };
    } catch (e) {
      return { ok: false, message: e instanceof AiError ? e.message : "Essai impossible." };
    }
  }
}
