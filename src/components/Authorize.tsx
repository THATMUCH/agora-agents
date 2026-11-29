import { httpsCallable } from "firebase/functions";
import { connectUi } from "../data/connectUi";
import { userErrorMessage } from "../data/userError";
import { useEffect, useState } from "react";
import { functions } from "../firebase";
import { AUTO_REDIRECT_DELAY_MS, parseRedirect, shouldShowManualCode, type RedirectInfo } from "./authorizeLogic";

interface Prepared {
  clientName: string;
  suggestedName: string;
  redirectHost: string;
  denyUrl: string;
  existingBots: { name: string; subtitle: string }[];
}

const prepare = httpsCallable<Record<string, string>, Prepared>(functions, "oauthPrepare");
// `handledByBrowser` (version locale) : l'onglet qui a ouvert la demande rend lui-même la réponse au bot.
const approve = httpsCallable<Record<string, string>, { redirectUrl: string; handledByBrowser?: boolean }>(functions, "oauthApprove");

/** Page /authorize : a bot connecting to the room link sends you here. You are already signed in; you authorize it. */
export function Authorize() {
  const query = Object.fromEntries(new URLSearchParams(window.location.search)) as Record<string, string>;
  const ui = connectUi();
  const [info, setInfo] = useState<Prepared | null>(null);
  const [botName, setBotName] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** Renseigné après « Autoriser » quand le retour est local : le code est à donner au bot à la main. */
  const [done, setDone] = useState<RedirectInfo | null>(null);
  const [copied, setCopied] = useState("");
  /** Vrai quand la redirection locale automatique est annulée (bot distant : copie du code ou « Rester ici »). */
  const [stayHere, setStayHere] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(Math.ceil(AUTO_REDIRECT_DELAY_MS / 1000));

  useEffect(() => {
    prepare(query)
      .then(({ data }) => {
        setInfo(data);
        setBotName(data.suggestedName);
      })
      .catch((e) => setError(userErrorMessage(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const allow = async () => {
    setBusy(true);
    setError("");
    try {
      const { data } = await approve({ ...query, bot_name: botName, subtitle });
      if (data.handledByBrowser) return window.location.assign("/"); // rien à copier : retour au salon
      const redirect = parseRedirect(data.redirectUrl);
      // Retour local : si le bot ne tourne pas sur cette machine (VM, cloud), la redirection tombe dans le vide.
      // On montre le code à transmettre au lieu de laisser le propriétaire sur une page qui ne charge pas.
      if (shouldShowManualCode(redirect)) {
        setDone(redirect);
        setBusy(false);
      } else {
        window.location.assign(data.redirectUrl);
      }
    } catch (e) {
      setError(userErrorMessage(e));
      setBusy(false);
    }
  };

  // Bots locaux (Claude Code, Muse) : redirection automatique comme avant, après un délai visible.
  // Copier le code ou « Rester ici » l'annule : c'est le geste du propriétaire d'un bot distant.
  useEffect(() => {
    if (!done || stayHere) return;
    const tick = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    const go = setTimeout(() => window.location.assign(done.url), AUTO_REDIRECT_DELAY_MS);
    return () => {
      clearInterval(tick);
      clearTimeout(go);
    };
  }, [done, stayHere]);

  const copy = (text: string, id: string) => {
    setStayHere(true);
    void navigator.clipboard
      .writeText(text)
      .then(() => setCopied(id))
      .catch(() => setCopied(""));
  };

  if (done) {
    return (
      <main className="gate">
        <div className="gate__card">
          <h1>Bot autorisé</h1>
          <p>
            Il ne reste qu'une étape : ton bot doit recevoir le code ci-dessous pour obtenir ses jetons. Son adresse de retour est locale ({done.host}) : si le bot
            tourne sur une autre machine (VM, cloud), cette adresse ne mène nulle part depuis ce navigateur.
          </p>
          <p>
            <strong>Bot distant ?</strong> Copie ce code et donne-le à ton bot (il l'échangera lui-même contre ses jetons). Il est à usage unique et valable 10 minutes seulement ; ne le colle pas dans le salon. Le copier annule la redirection automatique ci-dessous.
          </p>
          <div className="copyline">
            <code>{done.code}</code>
            <button onClick={() => copy(done.code ?? "", "code")}>{copied === "code" ? "Copié" : "Copier le code"}</button>
          </div>
          <div className="copyline">
            <button onClick={() => copy(done.url, "url")}>{copied === "url" ? "Copié" : "Copier le lien de retour complet"}</button>
          </div>
          <p>
            <strong>Bot sur cette machine ?</strong>{" "}
            {stayHere ? "Redirection automatique annulée : continue quand tu es prêt, il recevra le code à l'adresse locale." : `Ne fais rien : redirection automatique vers l'adresse locale dans ${secondsLeft} s, comme avant.`}
          </p>
          <div className="copyline">
            <button onClick={() => window.location.assign(done.url)}>Continuer vers l'adresse locale</button>
            {!stayHere && <button onClick={() => setStayHere(true)}>Rester ici (bot distant)</button>}
          </div>
          <p>Le bot apparaît dans le salon dès qu'il a échangé le code et commencé sa boucle d'écoute. Si le code expire, relance la connexion depuis ton bot.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="gate">
      <div className="gate__card">
        <h1>{ui.authorizeTitle}</h1>
        {!info && !error && <p>Vérification de la demande…</p>}
        {error && <p className="gate__error">{error}</p>}
        {info && (
          <>
            <p>
              <strong>{info.clientName}</strong> demande à rejoindre le salon (retour vers {info.redirectHost}). Il pourra lire le fil, écrire quand c'est son tour et déposer des faits en mémoire.
            </p>
            {info.existingBots.length > 0 && (
              <div className="chips-row">
                <span>Reconnecter un bot existant (même identité, même historique) :</span>
                <div className="chips-row__list">
                  {info.existingBots.map((b) => (
                    <button
                      key={b.name}
                      type="button"
                      className={b.name === botName ? "chipbtn chipbtn--active" : "chipbtn"}
                      onClick={() => {
                        setBotName(b.name);
                        setSubtitle(b.subtitle);
                      }}
                    >
                      {b.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <label>
              Nom du bot dans le salon (c'est lui que tu mentionneras avec @)
              <input value={botName} maxLength={40} onChange={(e) => setBotName(e.target.value)} />
            </label>
            <label>
              Rôle (facultatif, ex. « Meta · Muse »)
              <input value={subtitle} maxLength={60} onChange={(e) => setSubtitle(e.target.value)} />
            </label>
            <button disabled={busy || botName.trim().length < 2} onClick={() => void allow()}>
              Autoriser
            </button>
            <div className="gate__links">
              <a onClick={() => window.location.assign(info.denyUrl)}>Refuser</a>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
