import { AGENT_NAME, HUMAN_NAME } from "../config";
import { useEffect, useState } from "react";
import { MAX_OBJECTIVE, MAX_ROLE_LENGTH, isContextEmpty, type ContextInput } from "../data/roomContext";
import { exportRoomSetup, setupFileName, stringifyRoomSetup } from "../data/roomSetup";
import type { RoutineView } from "../data/routinesApi";
import { userErrorMessage } from "../data/userError";
import type { RoomState } from "../types";
import { railStatus } from "./chatLogic";
import { avancement, draftErrors, draftToInput, rulesToText, updatedLabel, type ContextDraft } from "./contextLogic";
import { SharedNoteCard } from "./SharedNoteCard";
import { Avatar } from "./Sidebar";

/** Heure courante rafraîchie : le badge de repos expire sans action de l'utilisateur. */
function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** Formulaire « Modifier le contexte » : objectif, règles une par ligne, rôle de chaque bot dans ce salon. */
function ContextForm({ room, draft, setDraft, onSave, onCancel }: {
  room: RoomState;
  draft: ContextDraft;
  setDraft: (d: ContextDraft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const errors = draftErrors(draft);
  return (
    <form
      className="context-card context-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (errors.length === 0) onSave();
      }}
    >
      <label className="context-field">
        Objectif
        <textarea value={draft.objective} maxLength={MAX_OBJECTIVE} rows={3} autoFocus placeholder="Ce que ce salon doit produire…" onChange={(e) => setDraft({ ...draft, objective: e.target.value })} />
      </label>
      <label className="context-field">
        Règles du salon (une par ligne, 10 au maximum)
        <textarea value={draft.rulesText} rows={6} placeholder={`Un plan est proposé à ${HUMAN_NAME} et validé par lui avant tout codage.
…`} onChange={(e) => setDraft({ ...draft, rulesText: e.target.value })} />
      </label>
      <fieldset className="context-field context-roles-edit">
        <legend>Rôle de chaque bot dans ce salon</legend>
        {room.agents.map((a) => (
          <label key={a.id} className="context-role-edit">
            <Avatar initials={a.initials} color={a.color} size={28} />
            <span>{a.name}</span>
            <input
              value={draft.roles[a.id] ?? ""}
              maxLength={MAX_ROLE_LENGTH}
              placeholder="Rôle dans ce salon…"
              aria-label={`Rôle de ${a.name} dans ce salon`}
              onChange={(e) => setDraft({ ...draft, roles: { ...draft.roles, [a.id]: e.target.value } })}
            />
          </label>
        ))}
      </fieldset>
      {errors.length > 0 && (
        <ul className="context-form__errors" role="alert">
          {errors.map((err) => (
            <li key={err}>{err}</li>
          ))}
        </ul>
      )}
      <div className="context-form__actions">
        <button type="submit" className="btn-dark" disabled={errors.length > 0}>
          Enregistrer le contexte
        </button>
        <button type="button" className="btn-light" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </form>
  );
}

/**
 * Onglet Contexte (design v2, écran 2) : la fiche que chaque bot reçoit dans sa consigne — objectif, règles,
 * rôles dans ce salon — éditable par Admin, plus l'état d'avancement du plan et, à droite, comment les bots la reçoivent.
 */
export function RoomContextView({
  room,
  roomName = "salon",
  description = "",
  tag = "",
  onSave,
  onSaveNote,
  loadRoutines,
}: {
  room: RoomState;
  roomName?: string;
  description?: string;
  tag?: string;
  onSave?: (input: ContextInput) => void;
  onSaveNote?: (text: string, version: number) => Promise<{ ok: true; version: number; note: string } | { ok: false; error: string }>;
  /** When set, export includes schedule/webhook routine shapes without secrets. */
  loadRoutines?: () => Promise<RoutineView[]>;
}) {
  const now = useNow(10_000);
  const ctx = room.context;
  const empty = isContextEmpty(ctx);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ContextDraft>({ objective: "", rulesText: "", roles: {} });
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const { rows, doneCount } = avancement(room.tasks, room.agents);
  const updated = updatedLabel(ctx, room.agents, now);

  const startEdit = () => {
    setDraft({ objective: ctx.objective, rulesText: rulesToText(ctx.rules), roles: { ...ctx.roles } });
    setEditing(true);
  };

  const exportSetup = async () => {
    setExportError("");
    setExporting(true);
    try {
      const routines = loadRoutines ? await loadRoutines() : [];
      const setup = exportRoomSetup({
        name: roomName,
        description,
        tag,
        context: room.context,
        skills: room.skills,
        note: room.shared.note,
        agents: room.agents,
        routines,
      });
      const blob = new Blob([stringifyRoomSetup(setup)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = setupFileName(roomName);
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(userErrorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="context-layout">
      <div className="context-main">
        <div className="context-head">
          <div className="context-head__text">
            <h3 className="context-title">Contexte du salon</h3>
            <p className="context-intro">La fiche que chaque bot reçoit dans sa consigne. Un salon, un contexte : rien ne traverse d'un salon à l'autre.</p>
          </div>
          {!editing && (
            <div className="context-head__actions">
              <button type="button" className="btn-light" disabled={exporting} onClick={() => void exportSetup()}>
                {exporting ? "Export…" : "Exporter la configuration"}
              </button>
              {onSave && (
                <button type="button" className="btn-dark" onClick={startEdit}>
                  Modifier le contexte
                </button>
              )}
            </div>
          )}
        </div>
        {exportError && (
          <p className="room-new__error" role="alert">
            {exportError}
          </p>
        )}

        {editing && onSave ? (
          <ContextForm
            room={room}
            draft={draft}
            setDraft={setDraft}
            onSave={() => {
              onSave(draftToInput(draft, room.agents));
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : empty ? (
          <section className="context-card">
            <p className="context-empty">Aucun contexte défini pour ce salon pour l'instant : ni objectif, ni règles, ni rôles. Les bots reçoivent donc uniquement le fil et la mémoire.{onSave ? " « Modifier le contexte » crée la fiche." : ""}</p>
          </section>
        ) : (
          <>
            {ctx.objective.trim() && (
              <section className="context-card">
                <h4 className="eyebrow">OBJECTIF</h4>
                <p className="context-objective">{ctx.objective}</p>
              </section>
            )}
            {ctx.rules.length > 0 && (
              <section className="context-card">
                <h4 className="eyebrow">RÈGLES DU SALON</h4>
                <ul className="context-rules">
                  {ctx.rules.map((r, i) => (
                    <li key={i}>
                      <span className="msg__mark msg__mark--check" aria-hidden="true">✓</span>
                      <span>{r}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="context-card">
              <h4 className="eyebrow">BOTS PRÉSENTS ET LEURS RÔLES</h4>
              <ul className="context-roles">
                {room.agents.map((a) => {
                  const st = railStatus(a, room.presence, now, false);
                  return (
                    <li key={a.id}>
                      <Avatar initials={a.initials} color={a.color} size={34} />
                      <span className="context-role__text">
                        <strong>{a.name}</strong>
                        <small>{ctx.roles[a.id] || "Aucun rôle défini dans ce salon"}</small>
                      </span>
                      {st.tone === "resting" && (
                        <span className="status-badge status-badge--resting">
                          <i className="status-badge__dot" aria-hidden="true" />
                          {st.label}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}

        <SharedNoteCard board={room.shared} agents={room.agents} onSave={onSaveNote} />

        <section className="context-card">
          <h4 className="eyebrow">ÉTAT D'AVANCEMENT</h4>
          {rows.length === 0 && doneCount === 0 ? (
            <p className="context-empty">Aucune tâche dans le plan de ce salon pour l'instant.</p>
          ) : (
            <>
              <ul className="avancement">
                {rows.map((r) => (
                  <li key={r.id}>
                    <span className="avancement__text">
                      <strong>{r.title}</strong>
                      <span>{r.sub}</span>
                    </span>
                    <span className={`av-pill av-pill--${r.pill.tone}`}>{r.pill.label}</span>
                  </li>
                ))}
              </ul>
              {doneCount > 0 && (
                <p className="context-done">
                  Plus {doneCount} tâche{doneCount > 1 ? "s" : ""} terminée{doneCount > 1 ? "s" : ""}.
                </p>
              )}
            </>
          )}
        </section>
      </div>

      <aside className="rail" aria-label="Le contexte côté bots">
        <section className="rail-card">
          <h3 className="rail-card__title">CÔTÉ BOTS</h3>
          <h4 className="rail-card__h">Comment les bots reçoivent ce contexte</h4>
          <p className="rail-card__p">{AGENT_NAME} joint cette fiche à chaque consigne. La lecture du salon la renvoie en tête, avant le fil : chaque bot sait où il est, pour quoi, et avec qui.</p>
          {updated && (
            <>
              <div className="rail-sep" />
              <p className="rail-card__meta">{updated}</p>
            </>
          )}
        </section>
        <section className="rail-card">
          <h3 className="rail-card__title">ÉTANCHÉITÉ</h3>
          <h4 className="rail-card__h">Invisible depuis les autres salons</h4>
          <p className="rail-card__p">Ce contexte n'existe que dans ce salon. Chaque salon a le sien, et aucun bot ne mélange les deux.</p>
        </section>
      </aside>
    </div>
  );
}
