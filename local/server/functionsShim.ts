// Remplace les modules `firebase-functions/*` et `firebase-admin/auth` dans la version locale : chaque « fonction » devient une simple
// description (genre + gestionnaire) que le serveur local branche sur HTTP, sur la base ou sur une minuterie.

export interface LocalRequest {
  data: Record<string, unknown>;
  auth?: { uid: string; token: { email?: string } };
}
export interface CreatedEvent {
  data: { data(): Record<string, unknown> };
  params: Record<string, string>;
}

export type LocalFunction =
  | { kind: "call"; handler: (request: LocalRequest) => Promise<unknown> }
  | { kind: "request"; handler: (req: unknown, res: unknown) => Promise<void> }
  | { kind: "created"; pattern: string; handler: (event: CreatedEvent) => Promise<void> }
  | { kind: "schedule"; handler: () => Promise<void> };

export class HttpsError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const onCall = (_options: unknown, handler: Extract<LocalFunction, { kind: "call" }>["handler"]): LocalFunction => ({ kind: "call", handler });
export const onRequest = (_options: unknown, handler: Extract<LocalFunction, { kind: "request" }>["handler"]): LocalFunction => ({ kind: "request", handler });
export const onDocumentCreated = (options: { document: string }, handler: Extract<LocalFunction, { kind: "created" }>["handler"]): LocalFunction => ({ kind: "created", pattern: options.document, handler });
export const onSchedule = (_options: unknown, handler: () => Promise<void>): LocalFunction => ({ kind: "schedule", handler });

let secret: (name: string) => string = () => "";
export function useSecrets(read: (name: string) => string) {
  secret = read;
}
export const defineSecret = (name: string) => ({ value: () => secret(name) });

/** « rooms/{roomId}/messages/{msgId} » comparé au chemin d'un document : les paramètres, ou null. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split("/");
  const got = path.split("/");
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i++) {
    const m = want[i].match(/^\{(\w+)\}$/);
    if (m) params[m[1]] = got[i];
    else if (want[i] !== got[i]) return null;
  }
  return params;
}

/** La seule personne d'une instance locale : celle qui est devant la machine. */
export const LOCAL_EMAIL = "local@agora.invalid";
export const getAuth = () => ({ getUser: async (uid: string) => ({ uid, email: LOCAL_EMAIL }) });
