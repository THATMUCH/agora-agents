import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError } from "./errors.js";
import { assertSafeBaseUrl, isBlockedIp, isLocalRuntime } from "./ssrf.js";

test("isBlockedIp covers private, loopback and link-local ranges", () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.5.5", "169.254.169.254", "0.0.0.0", "100.64.1.1", "::1", "fc00::1", "fe80::1"]) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "2001:4860:4860::8888"]) {
    assert.equal(isBlockedIp(ip), false, ip);
  }
  assert.equal(isBlockedIp("::ffff:127.0.0.1"), true);
});

test("isLocalRuntime reads AGORA_LOCAL", () => {
  assert.equal(isLocalRuntime({ AGORA_LOCAL: "1" }), true);
  assert.equal(isLocalRuntime({ AGORA_LOCAL: "0" }), false);
  assert.equal(isLocalRuntime({}), false);
});

test("cloud mode requires https and rejects private resolutions", async () => {
  const lookup = async () => ["8.8.8.8"];
  const ok = await assertSafeBaseUrl("https://api.openai.com/v1/", { allowPrivate: false, lookup });
  assert.equal(ok, "https://api.openai.com/v1");

  await assert.rejects(
    () => assertSafeBaseUrl("http://api.openai.com/v1", { allowPrivate: false, lookup }),
    (e: Error) => e instanceof ProviderError && /https/.test(e.message),
  );
  await assert.rejects(
    () => assertSafeBaseUrl("https://evil.test/v1", { allowPrivate: false, lookup: async () => ["127.0.0.1"] }),
    (e: Error) => e instanceof ProviderError && /privée|locale|private|local/i.test(e.message),
  );
  await assert.rejects(
    () => assertSafeBaseUrl("https://127.0.0.1/v1", { allowPrivate: false }),
    (e: Error) => e instanceof ProviderError,
  );
  await assert.rejects(
    () => assertSafeBaseUrl("https://user:pass@api.openai.com/v1", { allowPrivate: false, lookup }),
    (e: Error) => e instanceof ProviderError && /identifiant|mot de passe|username|password/i.test(e.message),
  );
});

test("local mode allows http to loopback / private addresses", async () => {
  const url = await assertSafeBaseUrl("http://127.0.0.1:11434/v1", { allowPrivate: true });
  assert.equal(url, "http://127.0.0.1:11434/v1");
  const lan = await assertSafeBaseUrl("http://192.168.1.10:1234/v1", { allowPrivate: true });
  assert.equal(lan, "http://192.168.1.10:1234/v1");
  await assert.rejects(
    () => assertSafeBaseUrl("http://example.com/v1", { allowPrivate: true, lookup: async () => ["93.184.216.34"] }),
    (e: Error) => e instanceof ProviderError && /http/.test(e.message),
  );
});
