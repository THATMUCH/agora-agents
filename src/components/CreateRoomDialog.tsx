import { useRef, useState } from "react";
import { prepareRoomCreation } from "../data/roomName";
import {
  MAX_SETUP_BYTES,
  parseRoomSetup,
  previewRoomSetup,
  type RoomSetup,
  type SetupPreview,
} from "../data/roomSetup";
import { ROOM_TEMPLATE_META, roomTemplate, type RoomTemplateId } from "../data/roomTemplates";
import { currentLanguage, languageOf } from "../data/uiLanguage";
import { userErrorMessage } from "../data/userError";
import type { Agent } from "../types";
import { useEscapeClose } from "./modalHooks";

export type CreateRoomRequest = {
  name: string;
  /** Bots invited at creation (mapped roles + any extras the human keeps). */
  botIds: string[];
  /** Role slot id → bot id. */
  roleMap: Record<string, string>;
  setup: RoomSetup;
  /** True only when the human checked the box after reading schedule prompts. */
  createScheduleRoutines: boolean;
};

type Step = "pick" | "map" | "preview";

interface CreateRoomDialogProps {
  roomNames: string[];
  bots: Agent[];
  language?: string;
  onCreate: (request: CreateRoomRequest) => Promise<void>;
  onClose: () => void;
}

/**
 * Create a room from a built-in template or an imported setup file.
 * Always creates a new room; never overwrites an existing one.
 */
export function CreateRoomDialog({ roomNames, bots, language, onCreate, onClose }: CreateRoomDialogProps) {
  useEscapeClose(onClose);
  const lang = languageOf(language ?? currentLanguage());
  const fileRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>("pick");
  const [name, setName] = useState("");
  const [setup, setSetup] = useState<RoomSetup | null>(null);
  const [preview, setPreview] = useState<SetupPreview | null>(null);
  const [roleMap, setRoleMap] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [allowRoutines, setAllowRoutines] = useState(false);
  const mcpBots = bots.filter((b) => b.mode === "mcp" || b.mode === "api");

  const chooseTemplate = (id: RoomTemplateId) => {
    const next = roomTemplate(id, lang);
    setSetup(next);
    setPreview(previewRoomSetup(next));
    setName(next.name ?? "");
    setRoleMap({});
    setAllowRoutines(false);
    setError("");
    setStep("map");
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    if (file.size > MAX_SETUP_BYTES) {
      setError(`Fichier trop volumineux (${MAX_SETUP_BYTES} octets au maximum).`);
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseRoomSetup(text, { byteLength: new TextEncoder().encode(text).length, existingRoomNames: roomNames });
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      setSetup(parsed.setup);
      setPreview(previewRoomSetup(parsed.setup));
      setName(parsed.setup.name ?? file.name.replace(/\.json$/i, ""));
      setRoleMap({});
      setAllowRoutines(false);
      setStep("map");
    } catch (e) {
      setError(userErrorMessage(e));
    }
  };

  const goPreview = () => {
    if (!setup) return;
    const prepared = prepareRoomCreation(name, roomNames);
    if (!prepared.ok) {
      setError(prepared.error);
      return;
    }
    setName(prepared.name);
    setError("");
    setStep("preview");
  };

  const submit = async () => {
    if (!setup) return;
    const prepared = prepareRoomCreation(name, roomNames);
    if (!prepared.ok) {
      setError(prepared.error);
      return;
    }
    const scheduleCount = preview?.scheduleRoutines.length ?? 0;
    const createScheduleRoutines = allowRoutines && scheduleCount > 0;
    const botIds = [...new Set(Object.values(roleMap).filter(Boolean))];
    setBusy(true);
    setError("");
    try {
      await onCreate({ name: prepared.name, botIds, roleMap, setup, createScheduleRoutines });
      onClose();
    } catch (e) {
      setError(userErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal" role="presentation" onClick={onClose}>
      <div className="modal__card modal__card--setup" role="dialog" aria-modal="true" aria-labelledby="create-room-title" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal__close" onClick={onClose}>
          Fermer
        </button>
        <h2 id="create-room-title">Nouveau salon</h2>
        <p className="modal__muted">
          Pars d&apos;un modèle, ou importe un fichier de configuration. Un salon neuf est créé ; rien n&apos;écrase un salon existant. Les bots ne reçoivent aucun droit terminal ni d&apos;approbation automatique.
        </p>

        {step === "pick" && (
          <>
            <h3>Modèles</h3>
            <ul className="setup-templates">
              {ROOM_TEMPLATE_META.map((meta) => (
                <li key={meta.id}>
                  <button type="button" className="setup-template" onClick={() => chooseTemplate(meta.id)}>
                    <strong>{meta.title[lang]}</strong>
                    <span>{meta.blurb[lang]}</span>
                  </button>
                </li>
              ))}
            </ul>
            <h3>Importer un fichier</h3>
            <p className="modal__muted">JSON `agora-room-setup` version 1, sans secrets.</p>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            <div className="context-form__actions">
              <button type="button" className="btn-light" onClick={onClose}>
                Annuler
              </button>
            </div>
          </>
        )}

        {step === "map" && setup && (
          <>
            <label className="context-field">
              Nom du salon
              <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus />
            </label>
            <h3>Associer les rôles aux bots</h3>
            <p className="modal__muted">Le modèle décrit des rôles, pas des bots. Associe chaque rôle à un bot déjà connecté, ou laisse vide pour plus tard.</p>
            {setup.roles.length === 0 ? (
              <p className="modal__muted">Aucun rôle dans ce fichier.</p>
            ) : (
              <ul className="setup-role-map">
                {setup.roles.map((role) => (
                  <li key={role.id}>
                    <label>
                      <span>
                        <strong>{role.label}</strong>
                        {role.description ? <small>{role.description}</small> : null}
                      </span>
                      <select
                        value={roleMap[role.id] ?? ""}
                        onChange={(e) => setRoleMap({ ...roleMap, [role.id]: e.target.value })}
                        aria-label={`Bot pour le rôle ${role.label}`}
                      >
                        <option value="">— Plus tard —</option>
                        {mcpBots.map((bot) => (
                          <option key={bot.id} value={bot.id}>
                            {bot.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            {mcpBots.length === 0 && <p className="modal__muted">Aucun bot sur le compte pour l&apos;instant : tu pourras en brancher après la création.</p>}
            <div className="context-form__actions">
              <button type="button" className="btn-dark" onClick={goPreview}>
                Aperçu
              </button>
              <button type="button" className="btn-light" onClick={() => { setStep("pick"); setSetup(null); setError(""); }}>
                Retour
              </button>
            </div>
          </>
        )}

        {step === "preview" && setup && preview && (
          <>
            <h3>Aperçu avant création</h3>
            <ul className="setup-preview">
              {preview.summary.map((line) => (
                <li key={line}>{line}</li>
              ))}
              <li>Salon : {name}</li>
              <li>
                Bots invités :{" "}
                {Object.values(roleMap).filter(Boolean).length
                  ? Object.entries(roleMap)
                      .filter(([, id]) => id)
                      .map(([slot, id]) => `${setup.roles.find((r) => r.id === slot)?.label ?? slot} → ${mcpBots.find((b) => b.id === id)?.name ?? id}`)
                      .join(", ")
                  : "aucun (tu pourras en ajouter)"}
              </li>
            </ul>
            <p className="setup-trust" role="note">
              N&apos;importe que des fichiers auxquels tu fais confiance. Les règles, les skills et la note partagée sont injectées dans le contexte de chaque bot. Les routines planifiées s&apos;exécutent seules, sur tes bots, selon l&apos;horaire indiqué.
            </p>
            <details className="setup-details" open>
              <summary>Règles ({setup.rules.length})</summary>
              {setup.rules.length === 0 ? (
                <p className="modal__muted">Aucune règle.</p>
              ) : (
                <ul className="setup-fulltext">
                  {setup.rules.map((rule) => (
                    <li key={rule}>{rule}</li>
                  ))}
                </ul>
              )}
            </details>
            <details className="setup-details" open>
              <summary>Skills ({setup.skills.length})</summary>
              {setup.skills.length === 0 ? (
                <p className="modal__muted">Aucune skill.</p>
              ) : (
                <ul className="setup-fulltext">
                  {setup.skills.map((skill) => (
                    <li key={`${skill.name}-${skill.ownerRole ?? ""}`}>
                      <strong>{skill.name}</strong>
                      {skill.description ? <span> — {skill.description}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
            </details>
            <details className="setup-details" open>
              <summary>Note partagée</summary>
              <pre className="setup-note">{setup.note || "(vide)"}</pre>
            </details>
            <details className="setup-details" open>
              <summary>Routines planifiées ({preview.scheduleRoutines.length})</summary>
              {preview.scheduleRoutines.length === 0 ? (
                <p className="modal__muted">Aucune routine planifiée.</p>
              ) : (
                <ul className="setup-fulltext">
                  {preview.scheduleRoutines.map((routine) => {
                    const trigger = routine.trigger;
                    const cron = trigger.type === "schedule" ? trigger.cron : "";
                    const timezone = trigger.type === "schedule" ? (trigger.timezone ?? "UTC") : "";
                    const botId = roleMap[routine.botRole];
                    const botName = botId ? (mcpBots.find((b) => b.id === botId)?.name ?? botId) : "non associé";
                    const roleLabel = setup.roles.find((r) => r.id === routine.botRole)?.label ?? routine.botRole;
                    return (
                      <li key={`${routine.name}-${routine.botRole}`}>
                        <strong>{routine.name}</strong>
                        <span>
                          {" "}
                          — {roleLabel} → {botName} · {cron} ({timezone})
                        </span>
                        <pre className="setup-note">{routine.prompt}</pre>
                      </li>
                    );
                  })}
                </ul>
              )}
            </details>
            {preview.webhookRoutines.length > 0 && (
              <p className="modal__muted" role="status">
                {preview.webhookRoutines.length} routine(s) webhook listée(s) : elles ne seront pas créées (il faut un secret fourni par toi plus tard).
              </p>
            )}
            {preview.scheduleRoutines.length > 0 && (
              <label className="setup-consent">
                <input type="checkbox" checked={allowRoutines} onChange={(e) => setAllowRoutines(e.target.checked)} />
                <span>Créer ces routines planifiées. J&apos;ai lu chaque consigne et j&apos;accepte qu&apos;elles s&apos;exécutent sur mes bots.</span>
              </label>
            )}
            <div className="context-form__actions">
              <button type="button" className="btn-dark" disabled={busy} onClick={() => void submit()}>
                {busy ? "Création…" : "Créer le salon"}
              </button>
              <button type="button" className="btn-light" disabled={busy} onClick={() => setStep("map")}>
                Retour
              </button>
            </div>
          </>
        )}

        {error && (
          <p className="room-new__error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
