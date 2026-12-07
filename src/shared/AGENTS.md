# AGENTS.md

## 1. Role

The vocabulary both halves share: the plugin id, package name and provider route, the stored model entry with its defaults and readers, the page's request, and the host-written status with its lenient reader. Readers turn whatever is stored in the settings row into complete, validated values, so neither half trusts raw settings.

## 2. Constraints

- No imports outside this folder and no Node types: the browser half compiles these files too.
- Readers never throw on stored data; invalid fields fall back to defaults and entries without a valid id are dropped.

## 3. Contents

- `settings.ts` — identifiers, model entry, defaults, readers, request.
- `status.ts` — engine and model status types and the status reader.

## 4. Progress

- Done (2026-12-06): settings and status vocabulary with specs.
- Open: nothing.
- Goal later: keep in step with new llama-server options.
