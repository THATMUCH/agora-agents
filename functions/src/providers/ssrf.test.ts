import assert from "node:assert/strict";
import { test } from "node:test";
import { ProviderError } from "./errors.js";
import { assertAgoraLocalNotInCloud, assertSafeBaseUrl, isBlockedIp, isLocalRuntime, parseIpv6Bytes } from "./ssrf.js";

test("isBlockedIp covers private, loopback and link-local ranges", () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.5.5", "169.254.169.254", "0.0.0.0", "100.64.1.1", "::1", "fc00::1", "fe80::1"]) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "2001:4860:4860::8888"]) {
    assert.equal(isBlockedIp(ip), false, ip);
  }
  assert.equal(isBlockedIp("::ffff:127.0.0.1"), true);
  assert.equal(isBlockedIp("::ffff:7f00:1"), true);
});

test("IPv6 forms that Node rewrites still block private targets", () => {
  const blocked = [
    "https://[::ffff:127.0.0.1]/v1",
    "https://[::ffff:169.254.169.254]/",
    "https://[::127.0.0.1]/",
    "https://[64:ff9b::a9fe:a9fe]/",
    "https://[2002:a9fe:a9fe::]/",
    "https://[fec0::1]/",
    "https://[::ffff:7f00:1]/v1",
    "https://[100::1]/",
    "https://[2001:db8::1]/",
    "https://[2001::1]/",
  ];
  for (const raw of blocked) {
    const host = new URL(raw).hostname.replace(/^\[|\]$/g, "");
    assert.equal(isBlockedIp(host), true, `${raw} → ${host}`);
  }
});

test("assertSafeBaseUrl rejects the IPv6 SSRF bypass URLs in cloud mode", async () => {
  for (const raw of [
    "https://[::ffff:127.0.0.1]/v1",
    "https://[::ffff:169.254.169.254]/",
    "https://[::127.0.0.1]/",
    "https://[64:ff9b::a9fe:a9fe]/",
    "https://[2002:a9fe:a9fe::]/",
    "https://[fec0::1]/",
  ]) {
    await assert.rejects(
      () => assertSafeBaseUrl(raw, { allowPrivate: false }),
      (e: Error) => e instanceof ProviderError,
      raw,
    );
  }
});

test("decimal/hex/octal IPv4 literals are normalized by URL and blocked", async () => {
  // Node's URL parser normalizes these; we still refuse the resulting private address.
  for (const raw of ["https://127.0.0.1/v1", "https://2130706433/", "https://0x7f000001/"]) {
    let hostname = "";
    try {
      hostname = new URL(raw).hostname;
    } catch {
      continue; // some Node versions reject odd forms at parse time — also fine
    }
    if (isBlockedIp(hostname) || hostname === "127.0.0.1") {
      await assert.rejects(() => assertSafeBaseUrl(raw, { allowPrivate: false }), (e: Error) => e instanceof ProviderError);
    }
  }
});

test("parseIpv6Bytes expands compressed and mapped forms", () => {
  const mapped = parseIpv6Bytes("::ffff:7f00:1");
  assert.ok(mapped);
  assert.equal(mapped![10], 0xff);
  assert.equal(mapped![11], 0xff);
  assert.equal(mapped![12], 0x7f);
  assert.equal(mapped![15], 0x01);
});

test("isLocalRuntime reads AGORA_LOCAL and refuses cloud combo", () => {
  assert.equal(isLocalRuntime({ AGORA_LOCAL: "1" }), true);
  assert.equal(isLocalRuntime({ AGORA_LOCAL: "0" }), false);
  assert.equal(isLocalRuntime({}), false);
  assert.throws(() => assertAgoraLocalNotInCloud({ AGORA_LOCAL: "1", K_SERVICE: "createApiBot" }), /AGORA_LOCAL/);
  assert.throws(() => isLocalRuntime({ AGORA_LOCAL: "1", FUNCTION_TARGET: "createApiBot" }), /AGORA_LOCAL/);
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
