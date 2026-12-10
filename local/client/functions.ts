// Remplace `firebase/functions` : chaque appel va au salon de cet ordinateur.
export function httpsCallable<Req = unknown, Res = unknown>(_functions: unknown, name: string) {
  return async (data?: Req): Promise<{ data: Res }> => {
    const res = await fetch(`/api/call/${name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data ?? {}), credentials: "same-origin" });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(out?.error?.message ?? "Le salon local n'a pas répondu."), {
        code: `functions/${out?.error?.code ?? "internal"}`,
        ...(out?.error?.details !== undefined ? { details: out.error.details } : {}),
      });
    }
    return { data: out.data as Res };
  };
}
