import { useEffect, useState } from "react";
import {
  clearRoomBridge,
  configureRoomBridge,
  getRoomBridge,
  setRoomBridgeEnabled,
  type BridgeView,
} from "../data/bridgeApi";
import { userErrorMessage } from "../data/userError";
import { useEscapeClose } from "./modalHooks";

/**
 * Opt-in Telegram bridge for one room: outbound approval/question notices,
 * sealed bot token, allow-listed inbound. Unavailable in demo mode (no server).
 */
export function BridgePanel({ roomId, roomName, onClose }: { roomId: string; roomName: string; onClose: () => void }) {
  const [bridge, setBridge] = useState<BridgeView | null>(null);
  const [error, setError] = useState("");
  const [token, setToken] = useState("");
  const [chatId, setChatId] = useState("");
  const [allowlist, setAllowlist] = useState("");
  const [saving, setSaving] = useState(false);

  const reload = () => {
    setError("");
    return getRoomBridge(roomId)
      .then((view) => {
        setBridge(view);
        setChatId(view.chatId);
        setAllowlist(view.allowlist.join(", "));
      })
      .catch((e: unknown) => setError(userErrorMessage(e)));
  };

  useEscapeClose(onClose);

  useEffect(() => {
    void reload();
  }, [roomId]);

  const parseAllowlist = () =>
    allowlist
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const view = await configureRoomBridge({
        roomId,
        chatId: chatId.trim(),
        allowlist: parseAllowlist(),
        ...(token.trim() ? { botToken: token.trim() } : {}),
      });
      setToken("");
      setBridge(view);
      setChatId(view.chatId);
      setAllowlist(view.allowlist.join(", "));
    } catch (e) {
      setError(userErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="bridge-title" onClick={onClose}>
      <div className="modal__card routines" onClick={(e) => e.stopPropagation()}>
        <h2 id="bridge-title">Bridge Telegram · {roomName}</h2>
        <p className="modal__muted">
          Optionnel. Envoie les demandes d&apos;approbation et les questions dans un chat Telegram. Les messages
          entrants ne sont acceptés que s&apos;ils viennent d&apos;un identifiant sur la liste. Désactivé par défaut.
        </p>
        {bridge === null && !error && <p className="modal__muted">Chargement…</p>}
        {error && (
          <p className="room-new__error" role="alert">
            {error}
          </p>
        )}
        {bridge && (
          <>
            <p className="modal__muted">
              État : {bridge.enabled ? "activé" : "désactivé"}
              {bridge.hasToken ? " · jeton enregistré" : " · aucun jeton"}
              {bridge.droppedCount > 0 ? ` · ${bridge.droppedCount} message(s) hors liste ignoré(s)` : ""}
            </p>
            <input
              aria-label="Jeton du bot Telegram"
              type="password"
              autoComplete="off"
              value={token}
              placeholder={bridge.hasToken ? "Jeton Telegram (laisser vide pour garder l'actuel)" : "Jeton Telegram (123456:ABC…)"}
              onChange={(e) => setToken(e.target.value)}
            />
            <input
              aria-label="Identifiant du chat"
              type="text"
              value={chatId}
              placeholder="Identifiant du chat (-100…)"
              onChange={(e) => setChatId(e.target.value)}
            />
            <input
              aria-label="Liste autorisée"
              type="text"
              value={allowlist}
              placeholder="Liste autorisée (ids Telegram, séparés par une virgule)"
              onChange={(e) => setAllowlist(e.target.value)}
            />
            {bridge.webhookUrl && (
              <p className="modal__muted">
                Webhook : <code className="routine__url">{bridge.webhookUrl}</code>
              </p>
            )}
            <div className="routine__actions">
              <button type="button" disabled={saving} onClick={() => void save()}>
                Enregistrer
              </button>
              <button
                type="button"
                disabled={!bridge.hasToken || saving}
                onClick={() =>
                  void setRoomBridgeEnabled(roomId, !bridge.enabled)
                    .then(setBridge)
                    .catch((e: unknown) => setError(userErrorMessage(e)))
                }
              >
                {bridge.enabled ? "Désactiver" : "Activer"}
              </button>
              <button
                type="button"
                className="modal__close"
                disabled={saving}
                onClick={() =>
                  void clearRoomBridge(roomId)
                    .then((view) => {
                      setBridge(view);
                      setChatId("");
                      setAllowlist("");
                      setToken("");
                    })
                    .catch((e: unknown) => setError(userErrorMessage(e)))
                }
              >
                Effacer
              </button>
              <button type="button" className="modal__close" onClick={onClose}>
                Fermer
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
