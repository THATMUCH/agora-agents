import { useEffect, useState } from "react";
import { revealText } from "../data/approvals";
import { currentLanguage } from "../data/runtimeMode";
import {
  formatSearchHitTime,
  loadedContentFromRoom,
  runRoomSearch,
  type SearchHit,
  type SearchKind,
  type SearchRoomInfo,
} from "../data/roomSearch";
import { searchUi } from "../data/searchUi";
import { userErrorMessage } from "../data/userError";
import type { RoomState } from "../types";
import { useEscapeClose } from "./modalHooks";

export interface SearchPanelProps {
  uid: string;
  rooms: SearchRoomInfo[];
  currentRoomId: string;
  currentRoomName: string;
  currentRoomState: RoomState;
  currentArchived?: boolean;
  onOpenHit: (hit: SearchHit) => void;
  onClose: () => void;
}

function Snippet({ text }: { text: string }) {
  return (
    <span className="searchx__snippet">
      {revealText(text).map((part, i) =>
        part.mark ? (
          <mark key={i} className="searchx__mark">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </span>
  );
}

/**
 * Cross-room search dialog: local mode uses the SQLite FTS index; hosted / demo
 * search only the loaded window and show that limit (issue #133).
 */
export function SearchPanel({
  uid,
  rooms,
  currentRoomId,
  currentRoomName,
  currentRoomState,
  currentArchived = false,
  onOpenHit,
  onClose,
}: SearchPanelProps) {
  const ui = searchUi(currentLanguage());
  const [query, setQuery] = useState("");
  const [roomId, setRoomId] = useState("");
  const [authorId, setAuthorId] = useState("");
  const [kind, setKind] = useState<"" | SearchKind>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [mode, setMode] = useState<"fts" | "clientLimited" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);

  useEscapeClose(onClose);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      setMode(null);
      setSearched(false);
      setError("");
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setBusy(true);
      setError("");
      void runRoomSearch({
        uid,
        rooms,
        loaded: [loadedContentFromRoom(currentRoomId, currentRoomName, currentRoomState, currentArchived)],
        filters: {
          query: q,
          roomId: roomId || undefined,
          authorId: authorId || undefined,
          kind: kind || undefined,
          fromTs: from ? Date.parse(from) || undefined : undefined,
          toTs: to ? Date.parse(to) + 86_400_000 - 1 || undefined : undefined,
          includeArchived,
        },
      })
        .then((result) => {
          if (cancelled) return;
          setHits(result.hits);
          setMode(result.mode);
          setSearched(true);
        })
        .catch((err) => {
          if (cancelled) return;
          setError(userErrorMessage(err));
          setHits([]);
          setSearched(true);
        })
        .finally(() => {
          if (!cancelled) setBusy(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, roomId, authorId, kind, from, to, includeArchived, uid, rooms, currentRoomId, currentRoomName, currentRoomState, currentArchived]);

  const authors = Array.from(
    new Set([
      ...currentRoomState.agents.map((a) => a.id),
      ...currentRoomState.messages.map((m) => m.authorId),
      "human",
    ]),
  ).sort();

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal__card searchx" role="dialog" aria-label={ui.dialogLabel} onClick={(e) => e.stopPropagation()}>
        <h2>{ui.dialogLabel}</h2>
        <p className="modal__muted">{ui.shortcutHint}</p>
        <label className="skill__field">
          <span className="skill__label">{ui.placeholder}</span>
          <input
            type="search"
            value={query}
            autoFocus
            placeholder={ui.placeholder}
            aria-label={ui.dialogLabel}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="searchx__filters memoryx__filters">
          <label className="skill__field">
            <span className="skill__label">{ui.filterRoom}</span>
            <select value={roomId} onChange={(e) => setRoomId(e.target.value)} aria-label={ui.filterRoom}>
              <option value="">{ui.allRooms}</option>
              {rooms.map((room) => (
                <option key={room.id} value={room.id}>
                  {room.name}
                  {room.archivedAt ? " (archived)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="skill__field">
            <span className="skill__label">{ui.filterAuthor}</span>
            <select value={authorId} onChange={(e) => setAuthorId(e.target.value)} aria-label={ui.filterAuthor}>
              <option value="">{ui.allAuthors}</option>
              {authors.map((id) => (
                <option key={id} value={id}>
                  {currentRoomState.agents.find((a) => a.id === id)?.name ?? id}
                </option>
              ))}
            </select>
          </label>
          <label className="skill__field">
            <span className="skill__label">{ui.filterKind}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as "" | SearchKind)} aria-label={ui.filterKind}>
              <option value="">{ui.allKinds}</option>
              <option value="message">{ui.kindMessage}</option>
              <option value="decision">{ui.kindDecision}</option>
              <option value="memory">{ui.kindMemory}</option>
            </select>
          </label>
          <label className="skill__field">
            <span className="skill__label">{ui.filterFrom}</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={ui.filterFrom} />
          </label>
          <label className="skill__field">
            <span className="skill__label">{ui.filterTo}</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label={ui.filterTo} />
          </label>
        </div>
        <label className="searchx__archived">
          <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />
          {ui.includeArchived}
        </label>
        {mode === "clientLimited" && <p className="searchx__limit" role="status">{ui.clientLimit}</p>}
        {mode === "fts" && <p className="modal__muted" role="status">{ui.ftsReady}</p>}
        {error && <p className="gate__error">{error}</p>}
        <div className="memoryx__bar">
          <p className="modal__muted">{busy ? ui.searching : searched ? ui.resultsCount(hits.length) : ui.emptyQuery}</p>
          <button type="button" className="modal__close" onClick={onClose}>
            {ui.close}
          </button>
        </div>
        <ul className="searchx__list">
          {searched && !busy && hits.length === 0 && !error && <li className="modal__muted">{ui.noResults}</li>}
          {hits.map((hit) => (
            <li key={`${hit.path}:${hit.docId}`}>
              <button type="button" className="searchx__hit" onClick={() => onOpenHit(hit)}>
                <span className="searchx__meta">
                  #{hit.roomName} · {hit.kind} · {hit.authorId}
                  {hit.ts ? ` · ${formatSearchHitTime(hit.ts, currentLanguage())}` : ""}
                </span>
                <Snippet text={hit.snippet} />
                <span className="searchx__open">{ui.openHit}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
