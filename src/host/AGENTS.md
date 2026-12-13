# AGENTS.md

## 1. Role

The host modules behind the entry. They find the engine, turn a model entry into a `llama-server` command line, run and watch one process per model, explain how a process ended, keep all processes and the `status` setting in step, and serve the `llama-cpp` provider: listing running models from their live `/props`, converting DSH requests to `/v1/chat/completions`, and translating the streamed reply back into DSH chunks.

## 2. Constraints

- Arguments llama.cpp would default anyway are left off the command line, so `--fit` can still adjust them; the server always binds 127.0.0.1 with no web UI and a random key passed as `LLAMA_API_KEY`, never on the command line, so it does not show in the process list.
- A leading `~` in model, projector, template, cache and log paths means the home directory.
- A process that ends while serving is reported through `onExit` with its signal, code, reason and log tail; a request in flight fails with `LLAMA_CPP_MODEL_EXITED`, which is not retried.
- Status writes go through `SettingsWriter` (one at a time, `set` only, outside open settings transactions) and at most once per second.
- No idle timeout on streaming: long prompts can take minutes before the first token.

## 3. Contents

- `engine.ts` — locate the plugin's engine or the configured override.
- `args.ts` — settings to command line, shell-style splitting, restart fingerprint.
- `server.ts` — one process: free port, log following, health and props, stop.
- `crash.ts` — exit facts and log lines to a reason.
- `manager.ts` — all processes, requests, auto-start, status.
- `status-writer.ts` — serial writes into the settings row.
- `adapter.ts` — the `llama-cpp` provider.
- `wire.ts` — DSH request to chat-completions body; thinking control; the request image target.
- `sse.ts` — SSE parsing, chunk translation, HTTP error codes.

## 4. Progress

- Done (2026-12-06): all modules with specs against a fake llama-server, including a crash in the middle of a request; checked end to end with a real Qwen4-35B-A3B, including its reasoning and tool-call streams.
- Open: download progress percentage.
- Goal later: router mode for many small models.
