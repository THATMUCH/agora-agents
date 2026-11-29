import { useEffect } from "react";

/** True when this key should close the open panel. */
export function closesOnEscape(key: string): boolean {
  return key === "Escape";
}

/** Ferme une modale avec la touche Échap, comme le bouton « Fermer » ou un clic hors de la carte. */
export function useEscapeClose(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (closesOnEscape(e.key)) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}
