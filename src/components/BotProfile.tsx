import { AGENT_NAME } from "../config";
import { useEffect, useState } from "react";
import { evaluateTest, testMessage } from "../data/botTest";
import { listApiModels, updateApiBotKey, updateApiBotModel } from "../data/botsApi";
import { listeningPrompt, workPrompt } from "../data/connectGuides";
import { connectUi } from "../data/connectUi";
import { inRoom } from "../data/membership";
import { activityOf, agentStatus, restLabel, restOf } from "../data/presence";
import type { Agent, MemoryFact, Message, RoomState, Skill } from "../types";
import { useEscapeClose } from "./modalHooks";
import { currentLanguage, hostedAction, runtimeMode } from "../data/runtimeMode";
import { userErrorMessage } from "../data/userError";
import { botActivity, cleanBotRename, formatBotDate, hasRenameErrors, MAX_BOT_NAME, MAX_BOT_SUBTITLE, validateBotRename } from "./botProfileLogic";
import { Avatar } from "./Sidebar";
import { WakeButton } from "./WakeButton";
import { wakeLabel } from "./wakeLogic";

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

interface BotProfileProps {
  bot: Agent;
  /** Tous les agents du salon (contrôle des noms déjà pris). */
  agents: Agent[];
  presence: RoomState["presence"];
  messages: Message[];
  memory: MemoryFact[];
  skills: Skill[];
  roomName: string;
  /** Bots invités dans ce salon ; null = salon sans liste (tous les bots du compte). */
  roomBotIds: string[] | null;
  /** Envoie un message de Admin dans le salon (test de connexion). */
  onTest: (text: string) => void;
  /** `botsApi.renameBot` : même identifiant, même historique. */
  onRename: (botId: string, name: string, subtitle?: string) => Promise<void>;
  /** `botsApi.removeBot` : déconnecte le bot et révoque ses jetons. */
  onRemove: (botId: string) => Promise<void>;
  /** `botsApi.setBotRest` : met le bot en repos jusqu'à `until`, ou le réveille avec null. */
  onRest: (botId: string, until: number | null, reason?: string) => Promise<void>;
  onClose: () => void;
}

/**
 * Fiche d'un bot, ouverte depuis la barre de gauche : identité, présence réelle, activité dans CE salon,
 * renommer / retirer / tester. Aucune donnée inventée : ce que l'interface ne connaît pas
 * (les autres salons) n'est pas affiché comme un fait.
 */
export function BotProfile({ bot, agents, presence, messages, memory, skills, roomName, roomBotIds, onTest, onRename, onRemove, onRest, onClose }: BotProfileProps) {
  const now = useNow(5_000);
  const st = agentStatus(bot, presence, now);
  const wake = wakeLabel(bot.wake, now);
  const rest = restOf(bot, now);
  const doing = st.state === "online" ? activityOf(bot.id, presence, now) : null;
  const activity = botActivity(bot, messages, memory, skills);
  const member = inRoom(roomBotIds, bot.id);

  const [testStart, setTestStart] = useState<number | null>(null);
  const tick = useNow(testStart ? 1000 : 60_000);
  const result = testStart ? evaluateTest(messages, bot.id, bot.name, testStart, tick) : null;

  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(bot.name);
  const [subtitle, setSubtitle] = useState(bot.subtitle);
  const [confirming, setConfirming] = useState(false);
  const [restEditing, setRestEditing] = useState(false);
  const [restMinutes, setRestMinutes] = useState(60);
  const [restReason, setRestReason] = useState("");
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyEditing, setKeyEditing] = useState(false);
  const [newApiKey, setNewApiKey] = useState("");
  const [keyDone, setKeyDone] = useState("");
  const [modelEditing, setModelEditing] = useState(false);
  const [modelValue, setModelValue] = useState(bot.model ?? "");
  const [modelChoices, setModelChoices] = useState<string[]>([]);
  const renameErrors = validateBotRename({ name, subtitle }, agents, bot.id);
  const language = currentLanguage();
  const ui = connectUi(language);
  const hosted = hostedAction(runtimeMode(), "test", language);
  const lockReason = hosted.enabled ? "" : hosted.reason;
  const locked = lockReason !== "";
  const isApi = bot.mode === "api";

  useEscapeClose(onClose);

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

  const saveRename = () => {
    const clean = cleanBotRename({ name, subtitle });
    void run(() => onRename(bot.id, clean.name, clean.subtitle), () => setEditing(false));
  };

  const copy = (text: string, id: string) => {
    void navigator.clipboard.writeText(text).then(() => setCopied(id));
  };

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal__card botprofile" role="dialog" aria-label={`Fiche de ${bot.name}`} onClick={(e) => e.stopPropagation()}>
        <div className="botprofile__head">
          <Avatar initials={bot.initials} color={bot.color} size={44} />
          <div className="botprofile__id">
            <h2>{bot.name}</h2>
            <p className="modal__muted">{bot.subtitle || (isApi ? "Bot API" : "Bot MCP")}</p>
          </div>
          <span className="botprofile__state">
            <i className={st.state === "online" ? "dot dot--on" : st.state === "error" ? "dot dot--err" : st.state === "resting" ? "dot dot--rest" : "dot dot--off"} />
            {st.state === "online" ? "En ligne" : st.state === "error" ? "En erreur" : st.state === "resting" ? "En repos" : "Hors ligne"}
          </span>
        </div>

        <dl className="botprofile__facts">
          <div>
            <dt>État en direct</dt>
            <dd>{st.label}</dd>
          </div>
          {rest && (
            <div>
              <dt>Repos</dt>
              <dd>
                En repos {restLabel(rest, now)}
                {rest.reason ? ` · ${rest.reason}` : ""} : {AGENT_NAME} ne lui donne pas la parole, les demandes restent dans le fil.
              </dd>
            </div>
          )}
          {doing && (
            <div>
              <dt>En ce moment</dt>
              <dd>{doing}</dd>
            </div>
          )}
          {wake && (
            <div>
              <dt>Lanceur (session sur ta machine)</dt>
              <dd>
                <span className={`wake-status wake-status--${wake.tone}`}>{wake.label}</span>
                {wake.command && (
                  <>
                    <br />
                    Lance-le et laisse-le tourner : <code className="wake-cmd">{wake.command}</code>
                  </>
                )}
              </dd>
            </div>
          )}
          <div>
            <dt>Salon #{roomName}</dt>
            <dd>{roomBotIds === null ? "Salon sans liste : il y est accueilli comme tous les bots du compte" : member ? "Participant de ce salon" : `Non invité dans ce salon (voir « ${connectUi().roomParticipants} »)`}</dd>
          </div>
          <div>
            <dt>Messages dans ce salon</dt>
            <dd>
              {activity.messageCount === 0
                ? "Aucun message dans ce salon pour l'instant"
                : `${activity.messageCount} message${activity.messageCount > 1 ? "s" : ""} · premier ${formatBotDate(activity.firstMessageTs)} · dernier ${formatBotDate(activity.lastMessage?.ts ?? null)}`}
            </dd>
          </div>
          {activity.chipCount > 0 && (
            <div>
              <dt>Actions rapportées</dt>
              <dd>{activity.chipCount} étiquette{activity.chipCount > 1 ? "s" : ""} (branche, fichier, vérification…) dans ce salon</dd>
            </div>
          )}
        </dl>
        <p className="modal__muted">L'activité des autres salons n'est pas connue depuis cet écran : seuls les chiffres de #{roomName} sont affichés.</p>

        <h3>Mémoire qu'il a déposée dans ce salon</h3>
        {activity.facts.length === 0 ? (
          <p className="modal__muted">Aucun fait déposé sous le nom « {bot.name} » dans ce salon.</p>
        ) : (
          <ul className="botprofile__list">
            {activity.facts.map((f) => (
              <li key={f.id}>{f.text}</li>
            ))}
          </ul>
        )}

        <h3>Ses skills</h3>
        {activity.skills.length === 0 ? (
          <p className="modal__muted">Aucune skill détenue dans ce salon.</p>
        ) : (
          <ul className="botprofile__list">
            {activity.skills.map((s) => (
              <li key={s.id}>
                <strong>{s.name}</strong>
                {s.description ? ` — ${s.description}` : ""}
              </li>
            ))}
          </ul>
        )}

        {result && (
          <p className={result.state === "ok" ? "botrow__test botrow__test--ok" : result.state === "waiting" ? "botrow__test" : "botrow__test botrow__test--ko"}>
            {result.state === "waiting" && `Test en cours dans #${roomName}… ${Math.max(0, Math.round((tick - (testStart ?? tick)) / 1000))} s`}
            {result.state === "ok" && `✓ A répondu en ${result.seconds} s : la connexion fonctionne.`}
            {result.state === "failed" && `✗ ${result.reason}`}
            {result.state === "timeout" && "✗ Pas de réponse : la session du bot n'écoute sans doute plus. Ouvre-en une nouvelle et colle le message d'équipe ou d'écoute ci-dessous."}
          </p>
        )}

        {editing ? (
          <div className="botprofile__edit">
            <label className="skill__field">
              Nom du bot
              <input value={name} maxLength={MAX_BOT_NAME} autoFocus onChange={(e) => setName(e.target.value)} />
            </label>
            {renameErrors.name && <p className="skill__error">{renameErrors.name}</p>}
            <label className="skill__field">
              Rôle (ex. « Meta · code »)
              <input value={subtitle} maxLength={MAX_BOT_SUBTITLE} onChange={(e) => setSubtitle(e.target.value)} />
            </label>
            {renameErrors.subtitle && <p className="skill__error">{renameErrors.subtitle}</p>}
            <div className="fact__actions">
              <button disabled={busy || hasRenameErrors(renameErrors)} onClick={saveRename}>
                Enregistrer
              </button>
              <button
                onClick={() => {
                  setEditing(false);
                  setName(bot.name);
                  setSubtitle(bot.subtitle);
                }}
              >
                Annuler
              </button>
            </div>
          </div>
        ) : modelEditing ? (
          <div className="botprofile__edit">
            <p className="botrow__hint">{ui.changeModelHelp}</p>
            <label className="skill__field">
              {ui.modelLabel}
              {modelChoices.length > 0 ? (
                <select value={modelValue} onChange={(e) => setModelValue(e.target.value)}>
                  {modelChoices.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              ) : (
                <input value={modelValue} maxLength={80} autoFocus onChange={(e) => setModelValue(e.target.value)} />
              )}
            </label>
            <div className="fact__actions">
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const models = await listApiModels({ provider: bot.provider || "muse", botId: bot.id });
                    const ids = models.map((m) => m.id);
                    setModelChoices(ids);
                    if (ids.length && !ids.includes(modelValue)) setModelValue(ids[0]);
                  })
                }
              >
                {ui.apiListModels}
              </button>
              <button
                disabled={busy || !modelValue.trim() || modelValue.trim() === bot.model}
                onClick={() =>
                  void run(async () => {
                    const done = await updateApiBotModel(bot.id, modelValue.trim());
                    setKeyDone(ui.modelChanged(done.model));
                  }, () => setModelEditing(false))
                }
              >
                {ui.saveModel}
              </button>
              <button onClick={() => setModelEditing(false)}>{ui.cancel}</button>
            </div>
          </div>
        ) : keyEditing ? (
          <div className="botprofile__edit">
            <p className="botrow__hint">{ui.replaceKeyHelp}</p>
            <label className="skill__field">
              {ui.newApiKeyLabel}
              <input
                type="password"
                autoComplete="off"
                value={newApiKey}
                maxLength={500}
                autoFocus
                onChange={(e) => setNewApiKey(e.target.value)}
                placeholder="LLM_…"
              />
            </label>
            <div className="fact__actions">
              <button
                disabled={busy || !newApiKey.trim()}
                onClick={() =>
                  void run(async () => {
                    await updateApiBotKey(bot.id, newApiKey.trim());
                    setNewApiKey("");
                    setKeyDone(ui.keyReplaced);
                  }, () => setKeyEditing(false))
                }
              >
                {ui.saveKey}
              </button>
              <button
                onClick={() => {
                  setKeyEditing(false);
                  setNewApiKey("");
                }}
              >
                {ui.cancel}
              </button>
            </div>
          </div>
        ) : restEditing ? (
          <div className="botprofile__edit">
            <label className="skill__field">
              Durée du repos
              <select value={restMinutes} onChange={(e) => setRestMinutes(Number(e.target.value))}>
                <option value={30}>30 minutes</option>
                <option value={60}>1 heure</option>
                <option value={120}>2 heures</option>
                <option value={240}>4 heures</option>
                <option value={1440}>24 heures</option>
              </select>
            </label>
            <label className="skill__field">
              Raison (facultatif, ex. « crédit épuisé »)
              <input value={restReason} maxLength={80} onChange={(e) => setRestReason(e.target.value)} />
            </label>
            <p className="botrow__hint">Pendant le repos, {AGENT_NAME} ne donnera pas la parole à {bot.name} ; les demandes qui le visent restent dans le fil et lui seront présentées à son retour.</p>
            <div className="fact__actions">
              <button disabled={busy} onClick={() => void run(() => onRest(bot.id, Date.now() + restMinutes * 60_000, restReason.trim() || undefined), () => setRestEditing(false))}>
                Mettre en repos
              </button>
              <button onClick={() => setRestEditing(false)}>Annuler</button>
            </div>
          </div>
        ) : confirming ? (
          <div className="botprofile__edit">
            <p className="botrow__hint">Retirer {bot.name} ? Il sera déconnecté tout de suite (ses jetons sont révoqués). Ses anciens messages restent dans le salon.</p>
            <div className="fact__actions">
              <button className="fact__danger" disabled={busy} onClick={() => void run(() => onRemove(bot.id), onClose)}>
                Déconnecter et retirer
              </button>
              <button onClick={() => setConfirming(false)}>Annuler</button>
            </div>
          </div>
        ) : (
          <div className="fact__actions">
            {locked && <p className="botrow__hint">{lockReason}</p>}
            <button
              disabled={locked || result?.state === "waiting"}
              title={lockReason || undefined}
              onClick={() => {
                if (locked) return;
                setTestStart(Date.now());
                onTest(testMessage(bot.name));
              }}
            >
              Tester
            </button>
            <button disabled={locked} title={lockReason || undefined} onClick={() => { if (!locked) setEditing(true); }}>Renommer</button>
            {isApi && (
              <button
                disabled={locked}
                title={lockReason || undefined}
                onClick={() => {
                  if (!locked) {
                    setKeyDone("");
                    setKeyEditing(true);
                  }
                }}
              >
                {ui.replaceKey}
              </button>
            )}
            {isApi && (
              <button
                disabled={locked}
                title={lockReason || undefined}
                onClick={() => {
                  if (!locked) {
                    setKeyDone("");
                    setModelValue(bot.model ?? "");
                    setModelChoices([]);
                    setModelEditing(true);
                  }
                }}
              >
                {ui.changeModel}
              </button>
            )}
            {!isApi && <WakeButton bot={bot} presence={presence} now={now} variant="profile" />}
            {!rest && <button disabled={locked} title={lockReason || undefined} onClick={() => { if (!locked) setRestEditing(true); }}>Mettre en repos</button>}
            <button disabled={locked} title={lockReason || undefined} onClick={() => { if (!locked) setConfirming(true); }}>Retirer</button>
          </div>
        )}
        {error && <p className="gate__error">{error}</p>}
        {keyDone && <p className="botrow__test botrow__test--ok">{keyDone}</p>}

        {!isApi && (
          <>
        <h3>Remettre ce bot en ligne</h3>
        <p className="modal__muted">
          Un bot n'est « en ligne » que pendant que sa session boucle sur <code>next_turn</code>. Si ton lanceur tourne, le bouton « Réveiller » ci-dessus relance sa session tout seul.
          Sinon, ouvre une nouvelle session de cette IA et colle l'un de ces messages (même nom = même bot, l'historique reste).
        </p>
        <div className="copyline">
          <button onClick={() => copy(workPrompt(bot.name, undefined, language), "work")}>{copied === "work" ? ui.copied : ui.copyWork}</button>
          <button onClick={() => copy(listeningPrompt(bot.name, undefined, language), "prompt")}>{copied === "prompt" ? ui.copied : ui.copyListen}</button>
        </div>
          </>
        )}
        {isApi && <p className="modal__muted">{ui.apiBotHint(bot.provider || "muse", bot.model)}</p>}

        <button className="modal__close" onClick={onClose}>
          {ui.close}
        </button>
      </div>
    </div>
  );
}
