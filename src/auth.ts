import { httpsCallable } from "firebase/functions";
import { onAuthStateChanged, type User } from "firebase/auth";
import { useEffect, useState } from "react";
import { userErrorMessage } from "./data/userError";
import { auth, functions } from "./firebase";

export type Session =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "denied"; user: User } // compte valide mais pas membre du salon
  | { status: "member"; user: User };

const join = httpsCallable<unknown, { member: boolean; owner: boolean }>(functions, "joinSalon");

/**
 * Connexion (mail + mot de passe) puis adhésion au salon.
 * Chaque compte a son espace (salons + bots) ; la première connexion le prépare.
 */
export function useSession(): Session {
  const [session, setSession] = useState<Session>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    const off = onAuthStateChanged(auth, (user) => {
      if (!user) return setSession({ status: "signedOut" });
      setSession({ status: "loading" });
      join()
        .then(({ data }) => alive && setSession(data.member ? { status: "member", user } : { status: "denied", user }))
        .catch((e) => {
          console.error("joinSalon", e);
          if (alive) setSession({ status: "denied", user });
        });
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  return session;
}

/** Sign-in failure: the same sentences as the rest of the app, never the raw code. */
export function authErrorMessage(e: unknown): string {
  return userErrorMessage(e);
}
