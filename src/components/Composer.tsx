import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Agent, BusyInputMode, RoomState } from "../types";
import { BUSY_MODE_HINT, BUSY_MODE_LABEL, normalizeBusyInputDefault } from "../data/busyInput";
import { resolveSelectedAgentTargetIds, stageAddressedBotIds, type SelectedAgentMention } from "../data/agentMentions";
import { isOnline, restOf } from "../data/presence";
import { Avatar } from "./Sidebar";

/** « @pho » juste avant le curseur : on est en train de taper une mention. */
const MENTION_BEFORE_CARET = /(^|\s)@([\p{L}\p{N}-]*)$/u;

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const MODES: BusyInputMode[] = ["interrupt", "queue", "steer"];

export function Composer({
  agents,
  presence,
  roomName,
  onSend,
  sendError = null,
  disabled = false,
  disabledReason,
  busy = false,
  busyDefault = "interrupt",
  steerFallbackHint = null,
  onBusyDefaultChange,
}: {
  agents: Agent[];
  presence: RoomState["presence"];
  roomName: string;
  onSend: (text: string, mode: BusyInputMode) => void;
  /** Failed send (clock skew, network, …). */
  sendError?: string | null;
  /** Archived rooms: hide the input and show a short explanation. */
  disabled?: boolean;
  disabledReason?: string;
  /** True while a bot (or Maestro) holds the floor — show busy-input modes. */
  busy?: boolean;
  /** Room default when the composer opens while busy. */
  busyDefault?: BusyInputMode;
  /** Shown when the current speaker cannot receive steer (API / Maestro). */
  steerFallbackHint?: string | null;
  /** Persist the chosen mode as this room's default. */
  onBusyDefaultChange?: (mode: BusyInputMode) => void;
}) {
  // On peut mentionner les bots (ils reçoivent la parole) ET Maestro, l'orchestrateur (elle répond elle-même).
  const mentionable = agents.filter((a) => a.mode === "mcp" || a.mode === "api" || a.mode === "driven");
  const [draft, setDraft] = useState("");
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null); // position du « @ » fermé avec Échap
  const [selected, setSelected] = useState<SelectedAgentMention[]>([]);
  const [mode, setMode] = useState<BusyInputMode>(() => normalizeBusyInputDefault(busyDefault));
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingCaret = useRef<number | null>(null);

  // When the room becomes busy, reset to the room default.
  useEffect(() => {
    if (busy) setMode(normalizeBusyInputDefault(busyDefault));
  }, [busy, busyDefault]);

  const match = MENTION_BEFORE_CARET.exec(draft.slice(0, caret));
  const atIndex = match ? caret - match[2].length - 1 : -1;
  const query = match ? norm(match[2]) : "";
  // Un bot en repos n'est pas proposé : Maestro ne lui donnerait pas la parole.
  const suggestions = match && atIndex !== dismissedAt ? mentionable.filter((a) => !restOf(a, Date.now()) && (norm(a.name).includes(query) || norm(a.id).includes(query))) : [];
  const open = suggestions.length > 0;
  const current = Math.min(active, Math.max(suggestions.length - 1, 0));

  // Après une insertion, on remet le curseur juste après la mention.
  useLayoutEffect(() => {
    if (pendingCaret.current !== null && inputRef.current) {
      inputRef.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  });

  const insert = (agent: { id: string; name: string }) => {
    const before = draft.slice(0, atIndex);
    const after = draft.slice(caret);
    const inserted = `@${agent.name} `;
    setDraft(before + inserted + after.replace(/^ /, ""));
    setCaret(before.length + inserted.length);
    pendingCaret.current = before.length + inserted.length;
    setSelected((current) => (current.some((picked) => picked.id === agent.id) ? current : [...current, { id: agent.id, name: agent.name }]));
    setActive(0);
    inputRef.current?.focus();
  };

  const send = () => {
    if (disabled) return;
    const text = draft.trim();
    if (!text) return;
    // The picker id is the target. A name typed by hand is not added here.
    stageAddressedBotIds(resolveSelectedAgentTargetIds(text, selected));
    setDraft("");
    setCaret(0);
    setDismissedAt(null);
    setSelected([]);
    onSend(text, busy ? mode : "interrupt");
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setActive((current + step + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        insert(suggestions[current]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedAt(atIndex);
        return;
      }
    }
    if (e.key === "Enter") send();
  };

  const now = Date.now();

  if (disabled) {
    return (
      <div className="composer-wrap">
        <p className="composer-wrap__archived" role="status">
          {disabledReason}
        </p>
      </div>
    );
  }

  return (
    <div className="composer-wrap">
      {open && (
        <ul className="mentions" role="listbox" aria-label="Mentionner un bot">
          {suggestions.map((a, i) => {
            const online = isOnline(a, presence, now);
            return (
              <li
                key={a.id}
                role="option"
                aria-selected={i === current}
                className={i === current ? "mention mention--active" : "mention"}
                onMouseDown={(e) => {
                  e.preventDefault(); // garde le focus dans le champ
                  insert(a);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <Avatar initials={a.initials} color={a.color} size={24} />
                <span className="mention__name">{a.name}</span>
                <span className="mention__sub">{online ? a.subtitle : `${a.subtitle} — hors ligne`}</span>
                <i className={online ? "dot dot--on" : "dot dot--off"} />
              </li>
            );
          })}
        </ul>
      )}
      {busy && (
        <div className="composer-busy" role="group" aria-label="How to deliver this message">
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              className={mode === m ? "composer-busy__opt composer-busy__opt--on" : "composer-busy__opt"}
              title={BUSY_MODE_HINT[m]}
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {BUSY_MODE_LABEL[m]}
            </button>
          ))}
          {mode === "steer" && steerFallbackHint && (
            <p className="composer-busy__fallback" role="status">
              {steerFallbackHint}
            </p>
          )}
          {onBusyDefaultChange && mode !== normalizeBusyInputDefault(busyDefault) && (
            <button type="button" className="composer-busy__default" onClick={() => onBusyDefaultChange(mode)}>
              Use as room default
            </button>
          )}
        </div>
      )}
      <div className="composer">
        <input
          ref={inputRef}
          value={draft}
          placeholder={`Écrire dans ${roomName}… (@ pour mentionner un bot)`}
          onChange={(e) => {
            setDraft(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setActive(0);
            setDismissedAt(null);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={onKeyDown}
        />
        <button type="button" onClick={send} disabled={!draft.trim()}>Envoyer</button>
      </div>
      {sendError && (
        <p className="composer-wrap__error" role="alert">
          {sendError}
        </p>
      )}
    </div>
  );
}
