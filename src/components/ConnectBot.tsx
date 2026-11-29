import { AGENT_NAME } from "../config";
import { httpsCallable } from "firebase/functions";
import { useEffect, useState } from "react";
import { botsOf } from "../data/agents";
import { evaluateTest, testMessage } from "../data/botTest";
import { createApiBot, createLauncherToken, listApiModels, removeBot, renameBot } from "../data/botsApi";
import { listeningPrompt, workPrompt } from "../data/connectGuides";
import { agentStatus } from "../data/presence";
import { connectOffer, currentLanguage, hostedAction, runtimeMode } from "../data/runtimeMode";
import { userErrorMessage } from "../data/userError";
import { functions } from "../firebase";
import type { Agent, Message, RoomState } from "../types";
import { useEscapeClose } from "./modalHooks";
import { LAUNCHER_COMMAND, launcherConfigExample } from "./wakeLogic";

const makeLink = httpsCallable<{ name: string; subtitle?: string }, { url: string }>(functions, "createBotLink");

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

function CopyLine({ text, id, copied, onCopy }: { text: string; id: string; copied: string; onCopy: (text: string, id: string) => void }) {
  return (
    <div className="copyline">
      <code>{text}</code>
      <button onClick={() => onCopy(text, id)}>{copied === id ? "Copié" : "Copier"}</button>
    </div>
  );
}

/** Un bot déjà connecté : état en direct, renommer, retirer. */
function BotRow({ bot, presence, now, messages, roomName, onTest, locked = false, lockReason = "" }: { bot: Agent; presence: RoomState["presence"]; now: number; messages: Message[]; roomName: string; onTest: (text: string) => void; locked?: boolean; lockReason?: string }) {
  const st = agentStatus(bot, presence, now);
  // Test de connexion : un message dans le salon courant, puis on lit le fil pour voir si le bot répond.
  const [testStart, setTestStart] = useState<number | null>(null);
  const tick = useNow(testStart ? 1000 : 60_000);
  const result = testStart ? evaluateTest(messages, bot.id, bot.name, testStart, tick) : null;
  const launch = () => {
    if (locked) return;
    setTestStart(Date.now());
    onTest(testMessage(bot.name));
  };
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(bot.name);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>, after?: () => void) => {
    if (locked) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      after?.();
    } catch (e) {
      setError(userErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="botrow">
      <div className="botrow__head">
        <i className={st.state === "online" ? "dot dot--on" : st.state === "resting" ? "dot dot--rest" : "dot dot--off"} />
        {editing ? (
          <input value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} />
        ) : (
          <strong>{bot.name}</strong>
        )}
        <span className="botrow__state">{st.label}</span>
      </div>
      {result && (
        <p className={result.state === "ok" ? "botrow__test botrow__test--ok" : result.state === "waiting" ? "botrow__test" : "botrow__test botrow__test--ko"}>
          {result.state === "waiting" && `Test en cours dans #${roomName}… ${Math.max(0, Math.round((tick - (testStart ?? tick)) / 1000))} s`}
          {result.state === "ok" && `✓ A répondu en ${result.seconds} s : la connexion fonctionne.`}
          {result.state === "failed" && `✗ ${result.reason}`}
          {result.state === "timeout" && "✗ Pas de réponse : la session du bot n'écoute sans doute plus. Ouvre-en une nouvelle et colle le message d'écoute."}
        </p>
      )}
      {st.state === "offline" && !editing && <p className="botrow__hint">Hors ligne : sa session n'écoute plus. Clique « Réveiller » sur sa fiche si ton lanceur tourne (bloc Lanceur ci-dessous), ou ouvre une nouvelle session de cette IA et colle le message d'écoute.</p>}
      {st.state === "resting" && !editing && <p className="botrow__hint">En repos : {AGENT_NAME} ne lui donne pas la parole. Réveille-le depuis sa fiche (barre de gauche) si besoin.</p>}
      <div className="fact__actions">
        {editing ? (
          <>
            <button disabled={busy || name.trim().length < 2} onClick={() => void run(() => renameBot(bot.id, name), () => setEditing(false))}>
              Enregistrer
            </button>
            <button onClick={() => (setEditing(false), setName(bot.name))}>Annuler</button>
          </>
        ) : confirming ? (
          <>
            <button className="fact__danger" disabled={busy} onClick={() => void run(() => removeBot(bot.id))}>
              Retirer définitivement
            </button>
            <button onClick={() => setConfirming(false)}>Annuler</button>
          </>
        ) : (
          <>
            {locked && <p className="botrow__hint">{lockReason}</p>}
            <button disabled={locked || result?.state === "waiting"} title={lockReason || undefined} onClick={launch}>
              Tester
            </button>
            <button disabled={locked} title={lockReason || undefined} onClick={() => { if (!locked) setEditing(true); }}>Renommer</button>
            <button disabled={locked} title={lockReason || undefined} onClick={() => { if (!locked) setConfirming(true); }}>Retirer</button>
          </>
        )}
      </div>
      {confirming && <p className="botrow__hint">Il sera déconnecté tout de suite. Ses anciens messages restent dans le salon.</p>}
      {error && <p className="gate__error">{error}</p>}
    </li>
  );
}

/** « Brancher un bot » : MCP (actuel) ou API fournisseur (Muse), et l'état des bots en direct. */
export function ConnectBot({ agents, presence, messages, roomName, onTest, onClose }: { agents: Agent[]; presence: RoomState["presence"]; messages: Message[]; roomName: string; onTest: (text: string) => void; onClose: () => void }) {
  useEscapeClose(onClose);
  const mode = runtimeMode();
  const language = currentLanguage();
  const offer = connectOffer(mode, mode === "demo" ? "" : window.location.origin, language);
  const guides = offer.guides;
  const [kind, setKind] = useState<"mcp" | "api">("mcp");
  const [client, setClient] = useState<"claude" | "muse" | "other">("claude");
  const guide = guides?.find((g) => g.id === client) ?? null;
  const lock = hostedAction(mode, "token", language);
  const lockReason = lock.enabled ? "" : lock.reason;
  const bots = botsOf(agents);
  const now = useNow(5_000);
  const [copied, setCopied] = useState("");
  const [promptName, setPromptName] = useState("");
  const [name, setName] = useState("");
  const [tokenUrl, setTokenUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Jeton du lanceur : gardé seulement ici, affiché une fois, jamais écrit dans le salon ni dans un log.
  const [launcher, setLauncher] = useState<{ token: string; url: string } | null>(null);
  const [launcherError, setLauncherError] = useState("");
  const [launcherBusy, setLauncherBusy] = useState(false);
  // API bot form: the key stays in this component until save; the server never returns it.
  const [apiName, setApiName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiModel, setApiModel] = useState("muse-spark-1.3");
  const [apiModels, setApiModels] = useState<string[]>([]);
  const [apiError, setApiError] = useState("");
  const [apiBusy, setApiBusy] = useState(false);
  const [apiDone, setApiDone] = useState("");

  const copy = (text: string, id: string) => {
    void navigator.clipboard.writeText(text).then(() => setCopied(id));
  };

  const generate = async () => {
    if (!lock.enabled) return;
    setBusy(true);
    setError("");
    try {
      setTokenUrl((await makeLink({ name })).data.url);
    } catch (e) {
      setError(userErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const generateLauncher = async () => {
    if (!lock.enabled) return;
    setLauncherBusy(true);
    setLauncherError("");
    try {
      setLauncher(await createLauncherToken());
    } catch (e) {
      setLauncherError(userErrorMessage(e));
    } finally {
      setLauncherBusy(false);
    }
  };

  const refreshModels = async () => {
    if (!lock.enabled || !apiKey.trim()) return;
    setApiBusy(true);
    setApiError("");
    try {
      const models = await listApiModels({ provider: "muse", apiKey });
      setApiModels(models.map((m) => m.id));
      if (models.length && !models.some((m) => m.id === apiModel)) setApiModel(models[0].id);
    } catch (e) {
      setApiError(userErrorMessage(e));
    } finally {
      setApiBusy(false);
    }
  };

  const saveApiBot = async () => {
    if (!lock.enabled) return;
    setApiBusy(true);
    setApiError("");
    setApiDone("");
    try {
      const result = await createApiBot({ name: apiName, provider: "muse", model: apiModel, apiKey });
      setApiKey("");
      setApiDone(`${result.name} est branché via l'API (${result.model}). La clé reste sur le serveur.`);
    } catch (e) {
      setApiError(userErrorMessage(e));
    } finally {
      setApiBusy(false);
    }
  };

  const launcherExample = mode === "demo" ? "" : launcherConfigExample(bots.filter((b) => b.mode === "mcp"), launcher?.url ?? window.location.origin);

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal__card" role="dialog" aria-label="Brancher un bot" onClick={(e) => e.stopPropagation()}>
        <h2>Brancher un bot</h2>

        {offer.explanation && <p className="modal__muted">{offer.explanation}</p>}

        <div className="tabs">
          <button className={kind === "mcp" ? "tab tab--active" : "tab"} onClick={() => setKind("mcp")}>
            MCP
          </button>
          <button className={kind === "api" ? "tab tab--active" : "tab"} onClick={() => setKind("api")}>
            API (Muse)
          </button>
        </div>

        {kind === "api" && (
          <>
            <p className="modal__muted">
              Le salon appelle Muse Spark (Meta Model API) pour ce bot : pas de client MCP à lancer. Tu colles ta propre clé ; elle est enregistrée côté serveur, jamais renvoyée au navigateur ni écrite dans le salon.
            </p>
            {!lock.enabled && <p className="botrow__hint">{lockReason}</p>}
            <ol className="steps">
              <li>
                Crée une clé sur le <a href="https://dev.meta.ai/docs/authentication" target="_blank" rel="noreferrer">tableau de bord Model API</a> (préfixe <code>LLM_</code>).
              </li>
              <li>Donne un nom au bot, colle la clé, choisis un modèle (ex. <code>muse-spark-1.3</code>), puis enregistre.</li>
              <li>Mentionne le bot dans le salon : le serveur appelle l&apos;API et poste la réponse comme n&apos;importe quel agent.</li>
            </ol>
            <div className="copyline">
              <input placeholder="Nom du bot (ex. Muse Spark)" value={apiName} maxLength={40} disabled={!lock.enabled} onChange={(e) => setApiName(e.target.value)} />
            </div>
            <div className="copyline">
              <input
                type="password"
                autoComplete="off"
                placeholder="Clé API (LLM_…)"
                value={apiKey}
                disabled={!lock.enabled}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <button disabled={!lock.enabled || apiBusy || !apiKey.trim()} onClick={() => void refreshModels()}>
                Lister les modèles
              </button>
            </div>
            <div className="copyline">
              {apiModels.length > 0 ? (
                <select value={apiModel} disabled={!lock.enabled} onChange={(e) => setApiModel(e.target.value)}>
                  {apiModels.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              ) : (
                <input placeholder="Modèle (muse-spark-1.3)" value={apiModel} maxLength={80} disabled={!lock.enabled} onChange={(e) => setApiModel(e.target.value)} />
              )}
              <button disabled={!lock.enabled || apiBusy || apiName.trim().length < 2 || !apiKey.trim() || !apiModel.trim()} onClick={() => void saveApiBot()}>
                Enregistrer
              </button>
            </div>
            {apiError && <p className="gate__error">{apiError}</p>}
            {apiDone && <p className="botrow__test botrow__test--ok">{apiDone}</p>}
          </>
        )}

        {kind === "mcp" && guides && guide && (
          <>
            <div className="tabs">
              {guides.map((g) => (
                <button key={g.id} className={g.id === client ? "tab tab--active" : "tab"} onClick={() => setClient(g.id)}>
                  {g.label}
                </button>
              ))}
            </div>
            <ol className="steps">
              {guide.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
            {guide.commands.map((c, i) => (
              <CopyLine key={c} text={c} id={`cmd-${i}`} copied={copied} onCopy={copy} />
            ))}
          </>
        )}

        {kind === "mcp" && (
          <>
        <h3>Mettre le bot en ligne</h3>
        <p className="modal__muted">
          Un bot n'est « en ligne » que pendant que sa session boucle sur <code>next_turn</code>. Colle l'un de ces messages au début de sa nouvelle session.
          <strong> Équipe</strong> : le bot travaille vraiment (code, tests) et rapporte ses actions dans le chat. <strong>Écoute</strong> : il discute seulement.
        </p>
        <input className="copyline__name" placeholder="Nom du bot (ex. Claude Code)" value={promptName} maxLength={40} onChange={(e) => setPromptName(e.target.value)} />
        <div className="copyline">
          <button onClick={() => copy(workPrompt(promptName || bots[0]?.name || ""), "work")}>{copied === "work" ? "Copié" : "Copier le message Équipe"}</button>
          <button onClick={() => copy(listeningPrompt(promptName || bots[0]?.name || ""), "prompt")}>{copied === "prompt" ? "Copié" : "Copier le message Écoute"}</button>
        </div>
          </>
        )}

        <h3>Bots connectés (tous tes salons)</h3>
        <p className="modal__muted">Pour choisir dans quels salons un bot parle, utilise « Participants du salon » dans la barre de gauche.</p>
        {bots.length === 0 ? (
          <p className="modal__muted">En attente d'un premier bot… Il apparaît ici dès qu'il s'est connecté.</p>
        ) : (
          <ul className="botlist">
            {bots.map((b) => (
              <BotRow key={b.id} bot={b} presence={presence} now={now} messages={messages} roomName={roomName} onTest={onTest} locked={!lock.enabled} lockReason={lockReason} />
            ))}
          </ul>
        )}

        {kind === "mcp" && mode !== "demo" && <h3>Lanceur : réveiller ou endormir un bot depuis le chat</h3>}
        {kind === "mcp" && mode !== "demo" && (<>
        <p className="modal__muted">
          Les boutons « Réveiller » et « Mettre en veille » (barre de gauche et fiche du bot) déposent une demande que seul un petit script sur ta machine peut exécuter :
          le serveur ne lance jamais rien tout seul, et la commande démarrée vient uniquement de ton fichier de configuration, jamais du réseau.
          {AGENT_NAME} n'est pas concerné : il tourne côté serveur.
        </p>
        <ol className="steps">
          <li>
            Crée le fichier de configuration <code>~/.salon-launcher.json</code> :
            <CopyLine text={`${LAUNCHER_COMMAND} --init`} id="launcher-init" copied={copied} onCopy={copy} />
          </li>
          <li>
            Génère le jeton du lanceur, puis colle-le dans ce fichier (champs <code>token</code> et <code>url</code>). Il n'est montré qu'une seule fois : ne le colle
            jamais dans le salon, un message ou un journal. Un nouveau jeton remplace l'ancien.
            <div className="copyline">
              <button disabled={launcherBusy} onClick={() => void generateLauncher()}>
                {launcher ? "Générer un nouveau jeton" : "Générer le jeton"}
              </button>
            </div>
            {launcherError && <p className="gate__error">{launcherError}</p>}
            {launcher && (
              <>
                <CopyLine text={launcher.token} id="launcher-token" copied={copied} onCopy={copy} />
                <CopyLine text={launcher.url} id="launcher-url" copied={copied} onCopy={copy} />
                <p className="botrow__hint">Note ce jeton maintenant : il ne sera plus affiché. Si tu le perds, génère-en un nouveau (l'ancien cessera de fonctionner).</p>
              </>
            )}
          </li>
          <li>
            Liste chaque bot dans le fichier : la clé est l'identifiant du bot
            {bots.filter((b) => b.mode === "mcp").length > 0 ? <> (les tiens MCP : {bots.filter((b) => b.mode === "mcp").map((b) => `${b.id} (${b.name})`).join(", ")})</> : " (visible ici dès qu'il est connecté)"}, avec son dossier de
            travail (<code>cwd</code>) et la commande qui ouvre sa session — adapte-la à ton IA (<code>claude</code>, <code>muse</code>…). Chaque bot doit déjà être
            connecté dans son dossier, comme pour une session normale.
            <pre className="launcher__config">{launcherExample}</pre>
            <div className="copyline">
              <button onClick={() => copy(launcherExample, "launcher-config")}>{copied === "launcher-config" ? "Copié" : "Copier l'exemple"}</button>
            </div>
          </li>
          <li>
            Lance le lanceur et laisse-le tourner, par exemple dans un onglet de terminal (il vérifie les demandes toutes les 5 secondes, Ctrl+C pour quitter) :
            <CopyLine text={LAUNCHER_COMMAND} id="launcher-run" copied={copied} onCopy={copy} />
          </li>
        </ol>
        </>)}

        {kind === "mcp" && mode !== "demo" && <h3>Bot distant ou sans navigateur : lien avec jeton</h3>}
        {kind === "mcp" && mode !== "demo" && (<>
        <p className="modal__muted">
          Pour un bot hébergé ailleurs (VM, cloud) ou une IA qui n'ouvre pas de fenêtre de connexion, ce parcours aboutit sans redirection : génère un lien avec jeton,
          place-le toi-même dans la configuration MCP de ce bot, et il est connecté. Il est montré une seule fois : ne le colle jamais dans une conversation.
        </p>
          <div className="copyline">
            <input placeholder="Nom du bot (ex. Atlas)" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            <button disabled={busy || name.trim().length < 2} onClick={() => void generate()}>
              Générer
            </button>
          </div>
          {error && <p className="gate__error">{error}</p>}
          {tokenUrl && <CopyLine text={tokenUrl} id="token" copied={copied} onCopy={copy} />}
        </>)}

        <button className="modal__close" onClick={onClose}>
          Fermer
        </button>
      </div>
    </div>
  );
}
