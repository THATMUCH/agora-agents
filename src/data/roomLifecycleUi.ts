import { currentLanguage, type UiLanguage } from "./runtimeMode";

/** Sidebar copy for archive / restore / delete (EN next to FR, like other bilingual helpers). */
export interface RoomLifecycleCopy {
  archivesHeading: string;
  archivedTag: string;
  archiveOpen: string;
  archiveConfirm: (name: string) => string;
  archiveAction: string;
  restoreOpen: string;
  restoreConfirm: (name: string) => string;
  restoreAction: string;
  deleteOpen: string;
  deleteConfirm: (name: string) => string;
  deleteAction: string;
  keepOneActive: string;
  cancel: string;
  composerDisabled: string;
}

const COPY: Record<UiLanguage, RoomLifecycleCopy> = {
  en: {
    archivesHeading: "ARCHIVES",
    archivedTag: "archived",
    archiveOpen: "Archive this room",
    archiveConfirm: (name) => `Archive “${name}”? It leaves the list; you can restore it. Bots stop writing here.`,
    archiveAction: "Confirm archive",
    restoreOpen: "Restore",
    restoreConfirm: (name) => `Restore “${name}” to the room list?`,
    restoreAction: "Restore",
    deleteOpen: "Delete…",
    deleteConfirm: (name) =>
      `Delete “${name}”? Messages, memory, skills, the plan, pending requests and routines for this room will be erased. Irreversible.`,
    deleteAction: "Delete permanently",
    keepOneActive: "You must keep at least one active room.",
    cancel: "Cancel",
    composerDisabled: "This room is archived. Restore it to write again.",
  },
  fr: {
    archivesHeading: "ARCHIVES",
    archivedTag: "archivé",
    archiveOpen: "Archiver ce salon",
    archiveConfirm: (name) => `Archiver « ${name} » ? Il quitte la liste ; tu pourras le restaurer. Les bots n'y écrivent plus.`,
    archiveAction: "Confirmer l'archivage",
    restoreOpen: "Restaurer",
    restoreConfirm: (name) => `Restaurer « ${name} » dans la liste des salons ?`,
    restoreAction: "Restaurer",
    deleteOpen: "Supprimer…",
    deleteConfirm: (name) =>
      `Supprimer « ${name} » ? Messages, mémoire, skills, plan, demandes en attente et routines de ce salon seront effacés. Irréversible.`,
    deleteAction: "Supprimer définitivement",
    keepOneActive: "Tu dois garder au moins un salon actif.",
    cancel: "Annuler",
    composerDisabled: "Ce salon est archivé. Restaure-le pour écrire à nouveau.",
  },
};

function languageOf(language?: string): UiLanguage {
  if (language === undefined) return currentLanguage();
  const base = language.trim().toLowerCase().split("-")[0];
  return base === "en" || base === "fr" ? base : currentLanguage();
}

export function roomLifecycleUi(language?: string): RoomLifecycleCopy {
  return COPY[languageOf(language)];
}
