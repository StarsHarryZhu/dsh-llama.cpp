# AGENTS.md

## 1. Role

The browser half: the settings page registered in the `plugins.bundle.config` slot under the package name, and the same page as a titled block in the `settings.models.footer` seat at the bottom of DSH's Settings → Models page (that page lists only providers with a settings namespace of their own, so this provider would not show there otherwise). It shows the engine, a card per model with its state badge, start/stop/restart buttons, live progress and facts, a crash report with advice and log tail, and every parameter in collapsible groups that save themselves 600 ms after the last edit. It talks to the host only through the `dsh-llama-cpp` settings form.

## 2. Constraints

- No harness imports, not even types: `host.ts` mirrors what the page reads structurally, with every field optional.
- A request is written only after pending edits are saved, so the host starts the model with what the page shows.
- Model cards use index keys, so editing an id does not remount the card.
- All copy goes through `locales.ts` in Chinese and English; class names carry the `dsh-llama-cpp-` prefix and colors come from the host's design tokens.

## 3. Contents

- `index.ts` — registration: dictionaries, stylesheet, settings page.
- `settings.tsx` — the page, its Settings → Models block, its autosave and its field components.
- `host.ts` — structural types of the host services the page uses.
- `locales.ts` — Chinese and English copy and the fallback translator.
- `styles.css` — the page's stylesheet, inlined by the build.
- `css.d.ts` — the type of the inlined stylesheet.

## 4. Progress

- Done (2026-12-06): page, autosave, requests and live status; the built bundle renders under jsdom in the client spec.
- Done (2026-12-07): the Settings → Models block.
- Open: checking the layout in the real web app and Desktop.
- Goal later: pick GGUF files from the Hugging Face cache.
