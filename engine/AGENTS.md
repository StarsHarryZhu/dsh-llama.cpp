# AGENTS.md

## 1. Role

The plugin's own llama.cpp engine. `engine.lock.json` pins the upstream repository, tag, commit, build number, the paths left out of the source copy, and the CMake arguments. `node scripts/engine.mjs sync` fills `llama.cpp/` with the pinned source, and `node scripts/engine.mjs build` compiles a static `llama-server` into `bin/<platform>-<arch>/` with an `engine.json` describing it; the host reads that folder through `src/host/engine.ts`. Only the lock file and this file are tracked.

## 2. Constraints

- The source copy holds tracked upstream files only and never `models/` or any GGUF file; a copy from a checkout must match the locked commit, or `--update-lock` moves the pin.
- The build is static (`BUILD_SHARED_LIBS=OFF`) and the build script refuses a binary that links anything outside the operating system; OpenSSL is linked statically when available, otherwise HTTPS is off and `engine.json` says so.
- The build number and commit are passed to CMake explicitly, because the source copy sits inside this plugin's own git repository.

## 3. Contents

- `engine.lock.json` — the pinned upstream commit and the build arguments.
- `llama.cpp` — git-ignored source copy made by `sync`.
- `build` — git-ignored CMake build trees, one per platform.
- `bin` — git-ignored built engines with their `engine.json`, one folder per platform.

## 4. Progress

- Done (2026-12-06): b13041 (56354d960) synced from the user's checkout and built on macOS arm64 with Metal, static OpenSSL and no web UI; the binary links only system frameworks.
- Open: builds for Linux and Windows have not been tried.
- Goal later: download prebuilt release archives where building is not possible.
