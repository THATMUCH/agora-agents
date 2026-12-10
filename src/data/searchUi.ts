import { languageOf, type UiLanguage } from "./uiLanguage";

/** EN/FR copy for the cross-room search panel (issue #133). */
export interface SearchUiCopy {
  button: string;
  dialogLabel: string;
  placeholder: string;
  shortcutHint: string;
  filterRoom: string;
  filterAuthor: string;
  filterKind: string;
  filterFrom: string;
  filterTo: string;
  includeArchived: string;
  allRooms: string;
  allAuthors: string;
  allKinds: string;
  kindMessage: string;
  kindDecision: string;
  kindMemory: string;
  emptyQuery: string;
  noResults: string;
  searching: string;
  /** Honest limit for hosted / demo mode. */
  clientLimit: string;
  /** Local FTS covers every room the person can see. */
  ftsReady: string;
  close: string;
  openHit: string;
  resultsCount: (n: number) => string;
}

const COPY: Record<UiLanguage, SearchUiCopy> = {
  en: {
    button: "Search",
    dialogLabel: "Search across rooms",
    placeholder: "Search messages, decisions, memory…",
    shortcutHint: "Ctrl+K or ⌘K",
    filterRoom: "Room",
    filterAuthor: "Author",
    filterKind: "Kind",
    filterFrom: "From",
    filterTo: "To",
    includeArchived: "Include archived rooms",
    allRooms: "All rooms",
    allAuthors: "Anyone",
    allKinds: "All kinds",
    kindMessage: "Message",
    kindDecision: "Decision",
    kindMemory: "Memory",
    emptyQuery: "Type a word, a phrase in quotes, or an @mention.",
    noResults: "No matches.",
    searching: "Searching…",
    clientLimit: "Searching the loaded messages in this room (full-text across every room needs local mode).",
    ftsReady: "Searching every room you can open.",
    close: "Close",
    openHit: "Open",
    resultsCount: (n) => (n === 1 ? "1 result" : `${n} results`),
  },
  fr: {
    button: "Rechercher",
    dialogLabel: "Rechercher dans les salons",
    placeholder: "Messages, décisions, mémoire…",
    shortcutHint: "Ctrl+K ou ⌘K",
    filterRoom: "Salon",
    filterAuthor: "Auteur",
    filterKind: "Type",
    filterFrom: "Du",
    filterTo: "Au",
    includeArchived: "Inclure les salons archivés",
    allRooms: "Tous les salons",
    allAuthors: "Tout le monde",
    allKinds: "Tous les types",
    kindMessage: "Message",
    kindDecision: "Décision",
    kindMemory: "Mémoire",
    emptyQuery: "Un mot, une expression entre guillemets, ou une @mention.",
    noResults: "Aucun résultat.",
    searching: "Recherche…",
    clientLimit: "Recherche dans les messages chargés de ce salon (l'index complet est réservé au mode local).",
    ftsReady: "Recherche dans tous les salons auxquels tu as accès.",
    close: "Fermer",
    openHit: "Ouvrir",
    resultsCount: (n) => (n === 1 ? "1 résultat" : `${n} résultats`),
  },
};

export function searchUi(language?: string): SearchUiCopy {
  return COPY[languageOf(language)];
}

export function searchUiLanguages(): UiLanguage[] {
  return Object.keys(COPY) as UiLanguage[];
}

/** True when this key chord should open the search panel. */
export function opensSearchShortcut(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): boolean {
  if (e.altKey || e.shiftKey) return false;
  return (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
}
