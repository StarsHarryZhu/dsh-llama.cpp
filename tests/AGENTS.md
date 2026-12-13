# AGENTS.md

## 1. Role

The vitest specs. The manager and adapter specs run real child processes of a fake llama-server (`fixtures/fake-llama-server.mjs`) through an executable wrapper in a temporary directory, so starting, health polling, `/props`, streaming, tool calls, overflow errors, crashes by signal, load failures and stopping are exercised end to end without a model. Pure specs cover the command line, the wire conversion, SSE translation and crash reasons; the client spec loads the built bundle the way the page does; two specs check the manifest and this documentation set.

## 2. Constraints

- Never start the real engine, load a real model, use the network or touch the user's DSH home.
- The client spec reads `lib/client.js`, so run `node build.js` first (`npm test` does).

## 3. Contents

- `helpers.ts` — fake engine wrapper, child-process spawner, test manager, waiting helper.
- `fixtures` — the fake llama-server.
- `manager.test.ts` — start, stop, nonces, crash, load failure, out of memory, deleted and stale models, auto-start, dispose.
- `adapter.test.ts` — listing, reasoning efforts, streaming order, tool calls, overflow, crash mid-request, replaced process, the DSH 0.3 image target.
- `args.test.ts` — shell splitting, flag mapping, launch, fingerprint, settings readers.
- `wire.test.ts` — message conversion, images, tool images, request body, thinking control.
- `sse.test.ts` — SSE splitting, chunk translation, usage, HTTP errors, props, crash reasons.
- `client.test.tsx` — the built settings page: summary, save before start, live status and crash, missing engine, adding a model, the Settings → Models block.
- `manifest.test.ts` — identity, engine range, browser half, titles, bundle row, engine lock, built files.
- `agents-md.test.ts` — every tracked folder carries a correct four-section AGENTS.md.

## 4. Progress

- Done (2026-12-06): all specs pass.
- Open: an end-to-end spec inside a real DSH host.
- Goal later: a recorded real llama-server stream as a fixture.
