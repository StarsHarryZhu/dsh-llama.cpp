# AGENTS.md

## 1. Role

The Plugins page metadata the host reads from the package's `./locale/*.json` export: the plugin's title and one-paragraph description in English and Chinese. Everything the settings page itself shows lives in `src/client/locales.ts`, not here; these two files only name and describe the plugin in the plugin list.

## 2. Constraints

- Each file is exactly `{ "meta": { "title", "description" } }`; `tests/manifest.test.ts` pins both titles.
- English copy uses sentence case.

## 3. Contents

- `en.json` — English title and description.
- `zh.json` — Chinese title and description.

## 4. Progress

- Done (2026-12-06): both languages written.
- Open: nothing.
- Goal later: keep in step with the README when features change.
