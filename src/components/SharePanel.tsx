import { useEffect, useState } from "react";
import {
  disableRoomShare,
  downloadShareExport,
  enableRoomShare,
  exportRoomShare,
  getRoomShareStatus,
  rotateRoomShare,
  shareLinkFromPath,
  type ShareScope,
  type ShareStatus,
} from "../data/share";
import { shareUi } from "../data/shareUi";
import { currentLanguage, runtimeMode } from "../data/runtimeMode";
import { userErrorMessage } from "../data/userError";

interface SharePanelProps {
  roomId: string;
  archived: boolean;
}

const emptyStatus = (): ShareStatus => ({
  enabled: false,
  sinceTs: 0,
  includeNote: false,
  includeMemory: false,
  createdAt: 0,
});

export function SharePanel({ roomId, archived }: SharePanelProps) {
  const copy = shareUi(currentLanguage());
  const mode = runtimeMode();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ShareStatus>(emptyStatus);
  const [scope, setScope] = useState<ShareScope>("whole");
  const [includeNote, setIncludeNote] = useState(false);
  const [includeMemory, setIncludeMemory] = useState(false);
  const [freshLink, setFreshLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || mode === "demo" || archived) return;
    let cancelled = false;
    void getRoomShareStatus(roomId)
      .then((share) => {
        if (cancelled) return;
        setStatus(share);
        setScope(share.sinceTs > 0 ? "fromNow" : "whole");
        setIncludeNote(share.includeNote);
        setIncludeMemory(share.includeMemory);
      })
      .catch((e) => {
        if (!cancelled) setError(userErrorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [open, roomId, mode, archived]);

  if (mode === "demo") return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      await action();
    } catch (e) {
      setError(userErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onEnable = () =>
    void run(async () => {
      const result = await enableRoomShare(roomId, { scope, includeNote, includeMemory });
      setStatus(result.share);
      setFreshLink(shareLinkFromPath(result.path));
    });

  const onDisable = () =>
    void run(async () => {
      setStatus(await disableRoomShare(roomId));
      setFreshLink("");
    });

  const onRotate = () =>
    void run(async () => {
      const result = await rotateRoomShare(roomId);
      setStatus(result.share);
      setFreshLink(shareLinkFromPath(result.path));
    });

  const onExport = (format: "html" | "markdown") =>
    void run(async () => {
      const result = await exportRoomShare(roomId, { format, scope, includeNote, includeMemory });
      downloadShareExport(result);
    });

  const onCopy = async () => {
    if (!freshLink) return;
    try {
      await navigator.clipboard.writeText(freshLink);
      setCopied(true);
    } catch {
      setError(freshLink);
    }
  };

  if (!open) {
    return (
      <button type="button" className="room-rename__open share-panel__open" onClick={() => setOpen(true)} disabled={archived}>
        {copy.open}
      </button>
    );
  }

  return (
    <div className="share-panel" role="region" aria-label={copy.heading}>
      <strong className="share-panel__title">{copy.heading}</strong>
      {archived ? (
        <p className="room-lifecycle__hint">{copy.archivedUnavailable}</p>
      ) : (
        <>
          <p className="room-lifecycle__hint">{mode === "local" ? copy.localOnly : copy.cloudHint}</p>
          <p className="room-lifecycle__hint">{status.enabled ? copy.enabled : copy.off}</p>
          <label className="share-panel__opt">
            <input type="radio" name="share-scope" checked={scope === "whole"} disabled={busy || status.enabled} onChange={() => setScope("whole")} />
            {copy.scopeWhole}
          </label>
          <label className="share-panel__opt">
            <input type="radio" name="share-scope" checked={scope === "fromNow"} disabled={busy || status.enabled} onChange={() => setScope("fromNow")} />
            {copy.scopeFromNow}
          </label>
          <label className="share-panel__opt">
            <input type="checkbox" checked={includeNote} disabled={busy || status.enabled} onChange={(e) => setIncludeNote(e.target.checked)} />
            {copy.includeNote}
          </label>
          <label className="share-panel__opt">
            <input type="checkbox" checked={includeMemory} disabled={busy || status.enabled} onChange={(e) => setIncludeMemory(e.target.checked)} />
            {copy.includeMemory}
          </label>

          {mode === "cloud" && (
            <span className="room-rename__actions share-panel__actions">
              {!status.enabled ? (
                <button type="button" disabled={busy} onClick={onEnable}>
                  {copy.enable}
                </button>
              ) : (
                <>
                  <button type="button" className="fact__danger" disabled={busy} onClick={onDisable}>
                    {copy.disable}
                  </button>
                  <button type="button" disabled={busy} onClick={onRotate}>
                    {copy.rotate}
                  </button>
                </>
              )}
            </span>
          )}

          {freshLink && (
            <div className="share-panel__link">
              <p className="room-lifecycle__hint">{copy.tokenOnce}</p>
              <code className="share-panel__url">{freshLink}</code>
              <button type="button" disabled={busy} onClick={() => void onCopy()}>
                {copied ? copy.copied : copy.copyLink}
              </button>
            </div>
          )}

          <span className="room-rename__actions share-panel__actions">
            <button type="button" disabled={busy} onClick={() => onExport("html")}>
              {copy.exportHtml}
            </button>
            <button type="button" disabled={busy} onClick={() => onExport("markdown")}>
              {copy.exportMd}
            </button>
          </span>
        </>
      )}
      <button type="button" className="room-rename__open" disabled={busy} onClick={() => { setOpen(false); setFreshLink(""); setError(""); }}>
        {copy.cancel}
      </button>
      {error && (
        <span className="room-new__error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
