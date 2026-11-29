import { useState } from "react";
import { MAX_NOTE_CHARS, writeNote, type SharedBoard } from "../data/sharedBoard";
import type { Agent } from "../types";
import { HUMAN_NAME } from "../config";

function authorName(id: string, agents: Agent[]): string {
  if (id === "human") return HUMAN_NAME;
  return agents.find((agent) => agent.id === id)?.name ?? id;
}

/**
 * Note partagée (context.md) et journal (log.md). L'enregistrement passe par le store,
 * qui refuse une version périmée. Le texte est affiché tel quel, jamais interprété.
 */
export function SharedNoteCard({
  board,
  agents,
  onSave,
}: {
  board: SharedBoard;
  agents: Agent[];
  onSave?: (text: string, version: number) => Promise<{ ok: true; version: number; note: string } | { ok: false; error: string }>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(board.note);
  const [baseVersion, setBaseVersion] = useState(board.noteVersion);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const preview = writeNote(board, { text: draft, expectedVersion: baseVersion, by: "human", now: 0 });
  const liveError = editing && !preview.ok ? preview.error : null;

  const start = () => {
    setDraft(board.note);
    setBaseVersion(board.noteVersion);
    setError(null);
    setEditing(true);
  };

  return (
    <>
      <section className="context-card">
        <div className="context-head">
          <h4 className="eyebrow">NOTE PARTAGÉE</h4>
          {onSave && !editing && (
            <button type="button" className="btn-dark" onClick={start}>
              Modifier la note
            </button>
          )}
        </div>
        <p className="context-empty">Le fichier context.md de ce salon. Chaque bot le reçoit au début de son tour. Une sauvegarde périmée est refusée.</p>
        {editing && onSave ? (
          <form
            className="context-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (liveError || saving) return;
              setSaving(true);
              void onSave(draft, baseVersion).then((result) => {
                setSaving(false);
                if (!result.ok) {
                  setError(result.error);
                  return;
                }
                setEditing(false);
                setError(null);
              });
            }}
          >
            <label className="context-field">
              Note (markdown)
              <textarea value={draft} rows={8} onChange={(event) => setDraft(event.target.value)} />
            </label>
            <p className="context-done">
              {draft.trim().length} / {MAX_NOTE_CHARS}
              {board.noteVersion > 0 ? ` · version ${board.noteVersion}` : ""}
            </p>
            {(liveError || error) && (
              <p className="context-form__errors" role="alert">
                {liveError ?? error}
              </p>
            )}
            <div className="context-form__actions">
              <button type="submit" className="btn-dark" disabled={!!liveError || saving}>
                Enregistrer la note
              </button>
              <button type="button" className="btn-light" onClick={() => setEditing(false)}>
                Annuler
              </button>
            </div>
          </form>
        ) : board.note ? (
          <p className="shared-note">{board.note}</p>
        ) : (
          <p className="context-empty">Aucune note pour l'instant.</p>
        )}
      </section>
      <section className="context-card">
        <h4 className="eyebrow">JOURNAL PARTAGÉ</h4>
        <p className="context-empty">Les bots y écrivent avec work_start, work_note et work_done. Ça n'ajoute pas de message et ça ne lance pas de tour.</p>
        {board.active.length === 0 ? (
          <p className="context-empty">Personne n'a de travail en cours.</p>
        ) : (
          <ul className="shared-log">
            {board.active.map((item) => (
              <li key={item.id}>
                <strong>{item.title}</strong>
                <span>{authorName(item.by, agents)}</span>
              </li>
            ))}
          </ul>
        )}
        {board.log.length > 0 && (
          <ul className="shared-log shared-log--history">
            {board.log.slice(-12).map((entry) => (
              <li key={entry.id}>
                <span className="shared-log__op">{entry.op}</span>
                <span>
                  {authorName(entry.by, agents)} — {entry.text}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
