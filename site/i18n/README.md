# Adding a language

The site is static. English is the default (`en.json`). Each language is one JSON file in this folder. If a key is missing at runtime, the page shows the English text.

1. Copy `en.json` to a new file named with the language code, for example `es.json`.
2. Translate the values. Keep every key. Do not add or rename keys. Leave commands, model ids, issue numbers, and the copyright line as they are.
3. Add one line to [`languages.json`](languages.json):

```json
{"code":"es","label":"Español"}
```

`label` is the name of the language in that language. It is what the switcher shows.

The page reads `?lang=es`, stores the visitor's choice in `localStorage` (not a cookie), and otherwise follows the browser language. There is no build step.

Check the files before a pull request:

```bash
node .github/scripts/check-site.mjs
```

The check fails if a language file does not have the same keys as `en.json`, or if `index.html` points at a missing local file or image. `languages.json` is the list of languages, not a translation, so it is not compared key by key.

Open the site through a static server. Opening `index.html` as a file cannot load the JSON.
