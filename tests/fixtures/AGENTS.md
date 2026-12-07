# AGENTS.md

## 1. Role

Test fixtures. `fake-llama-server.mjs` stands in for llama-server: it accepts the same command line, prints llama.cpp-like log lines, answers `/health` with 503 while "loading" and 200 after, serves `/props` and a streamed `/v1/chat/completions` with reasoning, text, tool calls and usage, and can fail to load, run out of memory, hang, or crash with SIGSEGV in the middle of a stream.

## 2. Constraints

- Plain Node with no dependencies; behavior is chosen by `FAKE_MODE`, `FAKE_LOAD_MS`, `FAKE_LEVELS`, `FAKE_THINKING` and words in the last chat message (`TOOL`, `CRASH`, `OVERFLOW`).
- It must keep requiring the Bearer key on everything but `/health`, as the real server does.

## 3. Contents

- `fake-llama-server.mjs` — the fake server.

## 4. Progress

- Done (2026-12-06): every mode the specs use.
- Open: nothing.
- Goal later: replay a recorded real stream.
