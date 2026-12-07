# AGENTS.md

## 1. Role

The plugin source. `index.ts` is the host entry: it declares the volatile settings row, registers the `llama-cpp` provider on `ctx.llm`, creates the model manager over `ctx.subprocess`, acts on the settings page's requests, writes the status back, and stops every process on dispose. `host/` holds the host modules, `client/` the settings page, and `shared/` the settings and status vocabulary both halves read.

## 2. Constraints

- `host/` and `index.ts` may use Node built-ins; `client/` and `shared/` must compile without Node types, and `shared/` imports nothing outside itself.
- A new host entry file must be listed in both `tsconfig.json` and `tsconfig.build.json`.

## 3. Contents

- `index.ts` — host entry: settings schema, provider registration, request handling, lifecycle.
- `host` — engine lookup, command line, process lifecycle, crash reasons, manager, adapter, wire format.
- `client` — the settings page on the Plugins screen.
- `shared` — settings and status types, defaults and readers.

## 4. Progress

- Done (2026-12-06): all modules written and type-checked; unit specs pass.
- Open: end-to-end check inside DSH.
- Goal later: a model discovery list for the DSH Models page.
