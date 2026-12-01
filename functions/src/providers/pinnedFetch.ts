/**
 * Fetch wrapper that re-checks DNS at connect time so a hostname cannot rebind
 * from a public IP (accepted at save) to a private one at request time.
 */
import { lookup as dnsLookup } from "node:dns";
import { Agent, fetch as undiciFetch } from "undici";
import { isBlockedIp, type LookupFn } from "./ssrf.js";
import { ProviderError } from "./errors.js";

export type PinnedFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

type DnsRow = { address: string; family: number };

/**
 * Build a fetch that pins connections through an undici Agent whose connect.lookup
 * refuses every blocked address. Keeps redirect: 'error'.
 */
export function createPinnedFetch(opts: { allowPrivate: boolean; lookup?: LookupFn }): PinnedFetch {
  const allowPrivate = opts.allowPrivate;
  const customLookup = opts.lookup;

  const lookup = (
    hostname: string,
    options: { all?: boolean; family?: number | string },
    callback: (err: Error | null, address: string | DnsRow[], family?: number) => void,
  ) => {
    const finish = (err: Error | null, addresses: string[]) => {
      if (err) {
        callback(err, "", 4);
        return;
      }
      const usable = allowPrivate ? addresses : addresses.filter((a) => !isBlockedIp(a));
      if (!usable.length) {
        callback(new ProviderError("L'adresse ne doit pas cibler une adresse privée ou locale.", "other"), "", 4);
        return;
      }
      if (options?.all) {
        callback(
          null,
          usable.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
        );
        return;
      }
      const chosen = usable[0];
      callback(null, chosen, chosen.includes(":") ? 6 : 4);
    };

    if (customLookup) {
      void customLookup(hostname)
        .then((addrs) => finish(null, addrs))
        .catch((e) => finish(e instanceof Error ? e : new Error(String(e)), []));
      return;
    }

    const family = typeof options?.family === "number" ? options.family : undefined;
    dnsLookup(hostname, { all: true, verbatim: true, ...(family ? { family } : {}) }, (err, result) => {
      if (err) {
        finish(err, []);
        return;
      }
      const rows = Array.isArray(result) ? result : [{ address: String(result), family: 4 as const }];
      finish(
        null,
        rows.map((r) => r.address),
      );
    });
  };

  const agent = new Agent({
    connect: {
      // undici LookupFunction typings differ by version; the runtime shape is what matters.
      lookup: lookup as never,
    },
  });

  return async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const res = await undiciFetch(url, {
      method: init.method,
      headers: init.headers as Record<string, string> | undefined,
      body: init.body as string | Buffer | undefined,
      signal: init.signal as AbortSignal | undefined,
      redirect: "error",
      dispatcher: agent,
    });
    return res as unknown as Response;
  };
}
