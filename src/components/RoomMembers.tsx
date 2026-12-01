import { connectUi } from "../data/connectUi";
import { inRoom, toggleBot } from "../data/membership";
import { agentStatus, restOf } from "../data/presence";
import type { Agent, RoomState } from "../types";
import { useEscapeClose } from "./modalHooks";
import { Avatar } from "./Sidebar";

/** Qui participe à CE salon : on coche les bots du compte qu'on veut y inviter. Maestro ne donne la parole qu'à eux. */
export function RoomMembers({
  roomName,
  accountBots,
  roomBotIds,
  presence,
  onChange,
  onClose,
}: {
  roomName: string;
  accountBots: Agent[];
  roomBotIds: string[] | null;
  presence: RoomState["presence"];
  onChange: (ids: string[]) => void;
  onClose: () => void;
}) {
  useEscapeClose(onClose);
  const now = Date.now();
  const allIds = accountBots.map((b) => b.id);
  const ui = connectUi();
  return (
    <div className="modal" onClick={onClose}>
      <div className="modal__card" role="dialog" aria-label={ui.roomMembersTitle(roomName)} onClick={(e) => e.stopPropagation()}>
        <h2>{ui.roomMembersTitle(roomName)}</h2>
        <p className="modal__muted">{ui.roomMembersHelp}</p>
        {accountBots.length === 0 ? (
          <p className="modal__muted">{ui.membersEmpty}</p>
        ) : (
          <ul className="botlist">
            {accountBots.map((b) => {
              const st = agentStatus(b, presence, now);
              return (
                <li key={b.id} className="botrow">
                  <label className="botrow__head">
                    <input type="checkbox" checked={inRoom(roomBotIds, b.id)} onChange={() => onChange(toggleBot(roomBotIds, allIds, b.id))} />
                    <Avatar initials={b.initials} color={b.color} size={24} dimmed={!!restOf(b, now)} />
                    <strong>{b.name}</strong>
                    <span className="botrow__state">{st.state === "online" ? ui.membersOnline : st.state === "resting" ? ui.membersResting : ui.membersOffline}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        <button className="modal__close" onClick={onClose}>
          {ui.close}
        </button>
      </div>
    </div>
  );
}
