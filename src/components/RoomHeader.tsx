import { useRef } from "react";
import { connectUi } from "../data/connectUi";
import { roomSubtitle } from "../data/roomMeta";
import type { RoomInfo } from "../data/rooms";
import { ROOM_TABS, tabForKey, type RoomTab } from "./roomTabsLogic";

/**
 * Shared room header (design v2): "# name", real subtitle (`description` + bot count),
 * tabs for the 4 screens, and the single "Connect a bot" button. Keyboard: arrows, Home, End.
 */
export function RoomHeader({ room, botCount, tab, onTab, onConnect }: {
  room: RoomInfo;
  botCount: number;
  tab: RoomTab;
  onTab: (tab: RoomTab) => void;
  onConnect: () => void;
}) {
  const refs = useRef(new Map<RoomTab, HTMLButtonElement>());
  const subtitle = roomSubtitle(room.description, botCount, undefined, room.project);
  const ui = connectUi();

  const move = (key: string) => {
    const next = tabForKey(tab, key);
    if (!next) return;
    onTab(next);
    refs.current.get(next)?.focus();
  };

  return (
    <header className="room-header">
      <div className="room-header__top">
        <h2 className="room-header__title">
          # {room.name}
          {subtitle && <span className="room-header__subtitle">{subtitle}</span>}
        </h2>
        <button type="button" className="room-header__connect" onClick={onConnect}>
          {ui.button}
        </button>
      </div>
      <nav className="room-tabs" role="tablist" aria-label="Écrans du salon" onKeyDown={(e) => move(e.key)}>
        {ROOM_TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              if (el) refs.current.set(t.id, el);
              else refs.current.delete(t.id);
            }}
            type="button"
            role="tab"
            id={`room-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`room-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={tab === t.id ? "room-tab room-tab--active" : "room-tab"}
            onClick={() => onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </header>
  );
}
