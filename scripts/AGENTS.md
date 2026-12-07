# AGENTS.md

## 1. Role

Developer scripts that run outside DSH. `engine.mjs` syncs the pinned llama.cpp source into `engine/llama.cpp`, builds the static `llama-server` into `engine/bin/<platform>-<arch>`, and reports the built engine. `link-dev.mjs` symlinks the compiler, the test runner, React and the host packages the plugin types against from the sibling DeepSeek Harness checkout into this package's own `node_modules`.

## 2. Constraints

- `engine.mjs` writes only under `engine/` (and its lock file with `--update-lock`); it downloads from GitHub only when `sync` gets no `--from` checkout.
- `link-dev.mjs` writes only inside `node_modules`, never touches the network, and never replaces a real directory.

## 3. Contents

- `engine.mjs` — engine `sync`, `build` and `status`.
- `link-dev.mjs` — development toolchain linker.

## 4. Progress

- Done (2026-12-06): both scripts work on macOS arm64.
- Open: the GitHub download path of `sync` has not been exercised.
- Goal later: share the engine build with a settings-page button.
