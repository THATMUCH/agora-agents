import { AGENT_NAME } from "../config";
import { httpsCallable } from "firebase/functions";
import { Fragment, useEffect, useState } from "react";
import { botsOf } from "../data/agents";
import { evaluateTest, testMessage } from "../data/botTest";
import { createApiBot, createLauncherToken, listApiModels, listBotProviders, removeBot, renameBot, type BotProviderInfo } from "../data/botsApi";
import { listeningPrompt, workPrompt } from "../data/connectGuides";
import { connectUi } from "../data/connectUi";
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

function CopyLine({ text, id, copied, onCopy, copyLabel, copiedLabel }: { text: string; id: string; copied: string; onCopy: (text: string, id: string) => void; copyLabel: string; copiedLabel: string }) {
  return (
    <div className="copyline">
      <code>{text}</code>
      <button onClick={() => onCopy(text, id)}>{copied === id ? copiedLabel : copyLabel}</button>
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

/** Connect a bot: one link, per-AI steps, and live bot status. Single entry point from the room header. */
export function ConnectBot({ agents, presence, messages, roomName, onTest, onClose }: { agents: Agent[]; presence: RoomState["presence"]; messages: Message[]; roomName: string; onTest: (text: string) => void; onClose: () => void }) {
  useEscapeClose(onClose);
  const mode = runtimeMode();
  const language = currentLanguage();
  const ui = connectUi(language);
  const offer = connectOffer(mode, mode === "demo" ? "" : window.location.origin, language);
  const guides = offer.guides;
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
  // Launcher token: kept only here, shown once, never written to the room or a log.
  const [launcher, setLauncher] = useState<{ token: string; url: string } | null>(null);
  const [launcherError, setLauncherError] = useState("");
  const [launcherBusy, setLauncherBusy] = useState(false);
  const [kind, setKind] = useState<"mcp" | "api">("mcp");
  // API bot form: the key stays in this component until save; the server never returns it.
  const [apiProviders, setApiProviders] = useState<BotProviderInfo[]>([]);
  const [apiProvider, setApiProvider] = useState("muse");
  const [apiName, setApiName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiBaseUrl, setApiBaseUrl] = useState("");
  const [apiModel, setApiModel] = useState("muse-spark-1.3");
  const [apiModels, setApiModels] = useState<string[]>([]);
  const [apiError, setApiError] = useState("");
  const [apiBusy, setApiBusy] = useState(false);
  const [apiDone, setApiDone] = useState("");

  const selectedProvider = apiProviders.find((p) => p.id === apiProvider) ?? null;
  const needsBaseUrl = !!selectedProvider?.allowsCustomBaseUrl;

  useEffect(() => {
    if (kind !== "api" || !lock.enabled || mode === "demo") return;
    let cancelled = false;
    void listBotProviders()
      .then((list) => {
        if (cancelled || !list.length) return;
        setApiProviders(list);
        setApiProvider((cur) => (list.some((p) => p.id === cur) ? cur : list[0].id));
      })
      .catch(() => {
        /* Catalog is optional: the form still works with a typed provider id. */
      });
    return () => {
      cancelled = true;
    };
  }, [kind, lock.enabled, mode]);

  useEffect(() => {
    const p = apiProviders.find((x) => x.id === apiProvider);
    if (!p) return;
    setApiModel(p.defaultModel);
    setApiModels([]);
    setApiBaseUrl(p.allowsCustomBaseUrl ? p.defaultBaseUrl : "");
  }, [apiProvider, apiProviders]);

  const mcpBots = bots.filter((b) => b.mode !== "api");

  const copy = (text: string, id: string) => {
    void navigator.clipboard.writeText(text).then(() => setCopied(id));
  };

  const copyLine = (text: string, id: string) => (
    <CopyLine text={text} id={id} copied={copied} onCopy={copy} copyLabel={ui.copy} copiedLabel={ui.copied} />
  );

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
      const models = await listApiModels({
        provider: apiProvider,
        apiKey,
        ...(needsBaseUrl && apiBaseUrl.trim() ? { baseUrl: apiBaseUrl.trim() } : {}),
      });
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
      const result = await createApiBot({
        name: apiName,
        provider: apiProvider,
        model: apiModel,
        apiKey,
        ...(needsBaseUrl && apiBaseUrl.trim() ? { baseUrl: apiBaseUrl.trim() } : {}),
      });
      setApiKey("");
      setApiDone(ui.apiSaved(result.name, result.model));
    } catch (e) {
      setApiError(userErrorMessage(e));
    } finally {
      setApiBusy(false);
    }
  };

  const launcherExample = mode === "demo" ? "" : launcherConfigExample(mcpBots, launcher?.url ?? window.location.origin);

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal__card" role="dialog" aria-label={ui.dialogLabel} onClick={(e) => e.stopPropagation()}>
        <h2>{ui.button}</h2>

        {offer.explanation && <p className="modal__muted">{offer.explanation}</p>}

        <div className="tabs">
          <button className={kind === "mcp" ? "tab tab--active" : "tab"} onClick={() => setKind("mcp")}>
            {ui.mcpTab}
          </button>
          <button className={kind === "api" ? "tab tab--active" : "tab"} onClick={() => setKind("api")}>
            {ui.apiTab}
          </button>
        </div>

        {kind === "api" && (
          <>
            <p className="modal__muted">{ui.apiIntro}</p>
            {!lock.enabled && <p className="botrow__hint">{lockReason}</p>}
            <ol className="steps">
              <li>{ui.apiStep1}</li>
              <li>{ui.apiStep2}</li>
              <li>{ui.apiStep3}</li>
            </ol>
            <label className="modal__muted">{ui.apiProviderLabel}</label>
            <div className="copyline">
              <select
                value={apiProvider}
                disabled={!lock.enabled}
                onChange={(e) => setApiProvider(e.target.value)}
                aria-label={ui.apiProviderLabel}
              >
                {(apiProviders.length
                  ? apiProviders
                  : [
                      { id: "muse", label: "Muse (Meta Model API)" },
                      { id: "openai", label: "OpenAI-compatible" },
                      { id: "anthropic", label: "Anthropic" },
                      { id: "gemini", label: "Gemini" },
                    ]
                ).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <p className="botrow__hint">{ui.apiProviderHelp(apiProvider)}</p>
            <div className="copyline">
              <input placeholder={ui.apiNamePlaceholder} value={apiName} maxLength={40} disabled={!lock.enabled} onChange={(e) => setApiName(e.target.value)} />
            </div>
            <div className="copyline">
              <input
                type="password"
                autoComplete="off"
                placeholder={ui.apiKeyPlaceholder}
                value={apiKey}
                disabled={!lock.enabled}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <button disabled={!lock.enabled || apiBusy || !apiKey.trim()} onClick={() => void refreshModels()}>
                {ui.apiListModels}
              </button>
            </div>
            {needsBaseUrl && (
              <>
                <div className="copyline">
                  <input
                    placeholder={ui.apiBaseUrlPlaceholder}
                    value={apiBaseUrl}
                    maxLength={200}
                    disabled={!lock.enabled}
                    onChange={(e) => setApiBaseUrl(e.target.value)}
                  />
                </div>
                <p className="botrow__hint">{ui.apiBaseUrlHelp}</p>
              </>
            )}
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
                <input placeholder={ui.apiModelPlaceholder} value={apiModel} maxLength={80} disabled={!lock.enabled} onChange={(e) => setApiModel(e.target.value)} />
              )}
              <button disabled={!lock.enabled || apiBusy || apiName.trim().length < 2 || !apiKey.trim() || !apiModel.trim()} onClick={() => void saveApiBot()}>
                {ui.apiSave}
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
              <Fragment key={c}>{copyLine(c, `cmd-${i}`)}</Fragment>
            ))}
          </>
        )}

        {kind === "mcp" && (
          <>
        <h3 aria-describedby="connect-online-tech">{ui.onlineHeading}</h3>
        <p className="modal__muted">
          {ui.onlineHelp} <span id="connect-online-tech">{ui.onlineTechNote}</span>
        </p>
        <input className="copyline__name" placeholder={ui.onlineNamePlaceholder} value={promptName} maxLength={40} onChange={(e) => setPromptName(e.target.value)} />
        <div className="copyline">
          <button onClick={() => copy(workPrompt(promptName || bots[0]?.name || "", undefined, language), "work")}>{copied === "work" ? ui.copied : ui.copyWork}</button>
          <button onClick={() => copy(listeningPrompt(promptName || bots[0]?.name || "", undefined, language), "prompt")}>{copied === "prompt" ? ui.copied : ui.copyListen}</button>
        </div>
          </>
        )}

        <h3>{ui.connectedHeading}</h3>
        <p className="modal__muted">{ui.connectedHelp}</p>
        {bots.length === 0 ? (
          <p className="modal__muted">{ui.waitingFirst}</p>
        ) : (
          <ul className="botlist">
            {bots.map((b) => (
              <BotRow key={b.id} bot={b} presence={presence} now={now} messages={messages} roomName={roomName} onTest={onTest} locked={!lock.enabled} lockReason={lockReason} />
            ))}
          </ul>
        )}

        {kind === "mcp" && mode !== "demo" && <h3 aria-describedby="connect-launcher-tech">{ui.launcherHeading}</h3>}
        {kind === "mcp" && mode !== "demo" && (<>
        <p className="modal__muted">
          {ui.launcherHelp} <span id="connect-launcher-tech">{ui.launcherTechNote}</span>
        </p>
        <ol className="steps">
          <li>
            {ui.launcherStep1Prefix}
            <code>~/.salon-launcher.json</code>
            {ui.launcherStep1Suffix}
            {copyLine(`${LAUNCHER_COMMAND} --init`, "launcher-init")}
          </li>
          <li>
            {ui.launcherStep2}
            <div className="copyline">
              <button disabled={launcherBusy} onClick={() => void generateLauncher()}>
                {launcher ? ui.generateTokenAgain : ui.generateToken}
              </button>
            </div>
            {launcherError && <p className="gate__error">{launcherError}</p>}
            {launcher && (
              <>
                {copyLine(launcher.token, "launcher-token")}
                {copyLine(launcher.url, "launcher-url")}
                <p className="botrow__hint">{ui.launcherTokenHint}</p>
              </>
            )}
          </li>
          <li>
            {ui.launcherStep3Prefix}
            {mcpBots.length > 0 ? ui.launcherStep3WithBots(mcpBots.map((b) => `${b.id} (${b.name})`).join(", ")) : ui.launcherStep3Empty}
            {ui.launcherStep3Suffix}
            <pre className="launcher__config">{launcherExample}</pre>
            <div className="copyline">
              <button onClick={() => copy(launcherExample, "launcher-config")}>{copied === "launcher-config" ? ui.copied : ui.copyExample}</button>
            </div>
          </li>
          <li>
            {ui.launcherStep4}
            {copyLine(LAUNCHER_COMMAND, "launcher-run")}
          </li>
        </ol>
        </>)}

        {kind === "mcp" && mode !== "demo" && <h3 aria-describedby="connect-remote-tech">{ui.remoteHeading}</h3>}
        {kind === "mcp" && mode !== "demo" && (<>
        <p className="modal__muted">
          {ui.remoteHelp} <span id="connect-remote-tech">{ui.remoteTechNote}</span>
        </p>
          <div className="copyline">
            <input placeholder={ui.remoteNamePlaceholder} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            <button disabled={busy || name.trim().length < 2} onClick={() => void generate()}>
              {ui.generate}
            </button>
          </div>
          {error && <p className="gate__error">{error}</p>}
          {tokenUrl && copyLine(tokenUrl, "token")}
        </>)}

        <button className="modal__close" onClick={onClose}>
          {ui.close}
        </button>
      </div>
    </div>
  );
}
