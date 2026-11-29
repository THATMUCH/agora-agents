import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const site = path.join(root, "site");
const i18nDir = path.join(site, "i18n");
const errors = [];

function fail(message) {
  errors.push(message);
}

function flatten(value, prefix = "") {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { [prefix]: value };
  }
  const out = {};
  for (const key of Object.keys(value)) {
    const next = prefix ? `${prefix}.${key}` : key;
    Object.assign(out, flatten(value[key], next));
  }
  return out;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    fail(`${path.relative(root, file)} is not valid JSON (${error.message})`);
    return null;
  }
}

const enPath = path.join(i18nDir, "en.json");
const en = readJson(enPath);
const enFlat = en ? flatten(en) : {};

for (const [key, value] of Object.entries(enFlat)) {
  if (typeof value !== "string" || value.trim() === "") {
    fail(`en.json ${key || "(root)"} must be a non-empty string`);
  }
}

const languageFiles = readdirSync(i18nDir).filter((name) => name.endsWith(".json") && name !== "languages.json");
for (const name of languageFiles) {
  if (name === "en.json") continue;
  const data = readJson(path.join(i18nDir, name));
  if (!data) continue;
  const flat = flatten(data);
  for (const key of Object.keys(enFlat)) {
    if (!(key in flat)) fail(`${name} is missing ${key}`);
    else if (typeof flat[key] !== "string" || flat[key].trim() === "") {
      fail(`${name} ${key} must be a non-empty string`);
    }
  }
  for (const key of Object.keys(flat)) {
    if (!(key in enFlat)) fail(`${name} has an extra key ${key}`);
  }
}

const languages = readJson(path.join(i18nDir, "languages.json"));
if (!Array.isArray(languages) || languages.length === 0) {
  fail("languages.json must be a non-empty array");
} else if (!languages.some((item) => item && item.code === "en")) {
  fail("languages.json must include English");
} else {
  const seen = new Set();
  for (const item of languages) {
    if (!item || typeof item.code !== "string" || typeof item.label !== "string") {
      fail("each languages.json entry needs a code and a label");
      continue;
    }
    if (!/^[a-z]{2,3}(-[a-z0-9]+)?$/.test(item.code)) fail(`language code ${item.code} is not a short code`);
    if (item.label.trim() === "") fail(`language ${item.code} needs a label`);
    if (seen.has(item.code)) fail(`language ${item.code} is listed twice`);
    seen.add(item.code);
    if (!existsSync(path.join(i18nDir, `${item.code}.json`))) {
      fail(`languages.json lists ${item.code} but ${item.code}.json is missing`);
    }
  }
}

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

const attr = /(?:href|src)\s*=\s*"([^"]*)"/gi;
const i18nAttr = /data-i18n(?:-alt|-aria)?\s*=\s*"([^"]+)"/gi;

for (const file of walk(site).filter((full) => full.endsWith(".html"))) {
  const html = readFileSync(file, "utf8");
  const rel = path.relative(root, file);
  if (/\bsrc\s*=\s*"https?:/i.test(html) && /<script\b/i.test(html)) {
    fail(`${rel} must not load a third-party script`);
  }
  if (/<script[^>]+src\s*=\s*"https?:/i.test(html)) fail(`${rel} must not load a third-party script`);
  if (/<link[^>]+rel\s*=\s*"stylesheet"[^>]+href\s*=\s*"https?:/i.test(html)) {
    fail(`${rel} must not load a third-party stylesheet`);
  }

  for (const match of html.matchAll(i18nAttr)) {
    if (!enFlat[match[1]]) fail(`${rel} uses missing translation key ${match[1]}`);
  }

  for (const match of html.matchAll(attr)) {
    const raw = match[1].trim();
    if (!raw || raw.startsWith("#") || raw.startsWith("?") || raw.startsWith("mailto:") || raw.startsWith("tel:") || raw.startsWith("data:")) {
      continue;
    }
    if (/^https?:\/\//i.test(raw)) continue;
    if (/^javascript:/i.test(raw)) {
      fail(`${rel} has a javascript URL`);
      continue;
    }
    const pathOnly = raw.split("#")[0].split("?")[0];
    if (!pathOnly) continue;
    if (pathOnly.startsWith("/")) {
      fail(`${rel} uses a root-relative URL (${raw}). Use a relative URL so the project site base path works.`);
      continue;
    }
    const target = path.resolve(path.dirname(file), pathOnly);
    const relative = path.relative(site, target);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      fail(`${rel} points outside site/: ${raw}`);
      continue;
    }
    if (!existsSync(target)) fail(`${rel} has a broken local link: ${raw}`);
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("site ok");
