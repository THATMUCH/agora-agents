/**
 * Errors from a model provider. `message` is safe to show in the room;
 * `detail` stays on the server (may mention account or quota codes) and must never be logged with the API key.
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly kind: "auth" | "quota" | "network" | "bad_response" | "other" = "other",
    public readonly detail = "",
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/** Map an HTTP status (and optional body snippet) to a clear, key-free sentence. */
export function errorFromStatus(status: number, bodySnippet = ""): ProviderError {
  const detail = bodySnippet.slice(0, 300);
  if (status === 401 || status === 403) {
    return new ProviderError("Clé API refusée : vérifie la clé dans le branchement du bot.", "auth", detail);
  }
  if (status === 429) {
    return new ProviderError("Quota ou limite de débit atteinte chez le fournisseur. Réessaie plus tard.", "quota", detail);
  }
  if (status >= 500) {
    return new ProviderError("Le fournisseur est indisponible pour le moment.", "network", detail);
  }
  return new ProviderError(`Le fournisseur a répondu ${status}.`, "other", detail);
}

export function networkError(cause: unknown): ProviderError {
  return new ProviderError("Fournisseur injoignable (réseau ou délai dépassé).", "network", String(cause));
}
