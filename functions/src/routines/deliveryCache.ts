/**
 * Ported from Zooid `packages/cli/src/daemon/delivery-cache.ts`
 * (https://github.com/zooid-ai/zooid).
 * Copyright (c) 2026 Zooid contributors, MIT License.
 *
 * Adapted for Agora: the clock is injected. A persistent store with the same
 * rule lives in `store.ts`, because a cloud instance does not keep this map.
 */

/** In-memory replay window. `seen` is true when `id` was already accepted and is still inside the ttl. */
export class DeliveryCache {
  private readonly expiryById = new Map<string, number>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.expiryById.size;
  }

  seen(id: string): boolean {
    this.evictExpired();
    const now = this.now();
    const expiry = this.expiryById.get(id);
    if (expiry !== undefined && expiry > now) return true;
    this.expiryById.set(id, now + this.ttlMs);
    return false;
  }

  private evictExpired(): void {
    const now = this.now();
    for (const [id, expiry] of this.expiryById) if (expiry <= now) this.expiryById.delete(id);
  }
}
