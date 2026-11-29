// Remplace `firebase/auth` : sur ta machine il n'y a ni compte ni mot de passe, une seule personne, toi.
export interface User {
  uid: string;
  email: string | null;
}

const ME: User = { uid: "local", email: "Sur cet ordinateur" };

export function onAuthStateChanged(_auth: unknown, next: (user: User | null) => void): () => void {
  let active = true;
  queueMicrotask(() => active && next(ME));
  return () => {
    active = false;
  };
}

const unavailable = async (..._args: unknown[]): Promise<never> => {
  throw new Error("Pas de compte en mode local.");
};
export const signInWithEmailAndPassword = unavailable;
export const createUserWithEmailAndPassword = unavailable;
export const sendPasswordResetEmail = unavailable;
export const signOut = async (_auth: unknown): Promise<void> => {};
