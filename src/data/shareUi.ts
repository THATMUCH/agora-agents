import { languageOf, type UiLanguage } from "./uiLanguage";

/** Sidebar copy for read-only share / export (EN next to FR). */
export interface ShareUiCopy {
  heading: string;
  open: string;
  localOnly: string;
  cloudHint: string;
  scopeWhole: string;
  scopeFromNow: string;
  includeNote: string;
  includeMemory: string;
  enable: string;
  disable: string;
  rotate: string;
  exportHtml: string;
  exportMd: string;
  copyLink: string;
  copied: string;
  tokenOnce: string;
  enabled: string;
  off: string;
  cancel: string;
  demoUnavailable: string;
  archivedUnavailable: string;
}

const COPY: Record<UiLanguage, ShareUiCopy> = {
  en: {
    heading: "Read-only share",
    open: "Share / export…",
    localOnly: "Local mode has no public URL. Export a self-contained file to share the conversation.",
    cloudHint: "Off by default. The link is read-only: no posting, approvals, Connect, bot keys, or member emails.",
    scopeWhole: "Whole room",
    scopeFromNow: "From now on",
    includeNote: "Include shared note",
    includeMemory: "Include memory facts",
    enable: "Create share link",
    disable: "Stop sharing",
    rotate: "Rotate link",
    exportHtml: "Export HTML",
    exportMd: "Export Markdown",
    copyLink: "Copy link",
    copied: "Copied",
    tokenOnce: "Copy this link now — it is shown only once.",
    enabled: "Sharing is on",
    off: "Sharing is off",
    cancel: "Close",
    demoUnavailable: "Share needs local or cloud mode.",
    archivedUnavailable: "Restore this room before sharing or exporting.",
  },
  fr: {
    heading: "Partage en lecture seule",
    open: "Partager / exporter…",
    localOnly: "Le mode local n'a pas d'adresse publique. Exporte un fichier autonome pour partager la conversation.",
    cloudHint: "Désactivé par défaut. Le lien est en lecture seule : pas d'écriture, d'approbations, de Connect, de clés ni d'e-mails.",
    scopeWhole: "Tout le salon",
    scopeFromNow: "À partir de maintenant",
    includeNote: "Inclure la note partagée",
    includeMemory: "Inclure la mémoire",
    enable: "Créer le lien",
    disable: "Arrêter le partage",
    rotate: "Renouveler le lien",
    exportHtml: "Exporter en HTML",
    exportMd: "Exporter en Markdown",
    copyLink: "Copier le lien",
    copied: "Copié",
    tokenOnce: "Copie ce lien maintenant — il n'est montré qu'une fois.",
    enabled: "Partage activé",
    off: "Partage désactivé",
    cancel: "Fermer",
    demoUnavailable: "Le partage demande le mode local ou cloud.",
    archivedUnavailable: "Restaure ce salon avant de partager ou d'exporter.",
  },
};

export function shareUi(language?: string): ShareUiCopy {
  return COPY[languageOf(language)];
}
