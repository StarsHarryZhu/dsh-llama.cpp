# dsh-llama.cpp

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Run GGUF models on your own machine and use them in DeepSeek Harness like any other model.**

[English](README.md) · [简体中文](README-zh.md)

dsh-llama.cpp is a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin that runs local GGUF models with [llama.cpp](https://github.com/ggml-org/llama.cpp). It registers a `llama-cpp` provider, runs every configured model in its own `llama-server` process, and puts every parameter on a settings page. Models that are running show up in DSH's model picker with streaming, tool calls, reasoning control and image input.

- **Every parameter lives on the settings page.** One card per model, each with its own start, stop and restart buttons.
- **The picker only lists running models.** Start a model and it appears; stop it or let it crash and it disappears.
- **A crash only takes down that model.** The card shows the reason, the signal and the last log lines while DSH keeps running.
- **The plugin ships its own engine.** It compiles a statically linked `llama-server` from a pinned llama.cpp commit, linking only operating-system libraries.
- **Real model features.** Streaming output, tool calls, thinking (a switch or levels, depending on what the model's chat template supports) and image input for vision models.

## Why each model gets its own process

llama.cpp is a C/C++ program. A segfault, a `GGML_ASSERT` or running out of memory ends the **whole process**, and that is just as true on a worker thread — DSH would exit with it. So the plugin gives every model its own `llama-server` process:

- It listens on `127.0.0.1` on a free port and requires a random API key passed through an environment variable (so it never shows up in the process list). The web UI is disabled, and other programs cannot reach it.
- DSH's subprocess service starts it and stops it when the plugin unloads or DSH exits.
- When it exits, the plugin works out why from the exit signal and the log (see [Troubleshooting](#troubleshooting)).

```text
DeepSeek Harness
└── llama-cpp provider
    └── model supervisor
        ├── llama-server (127.0.0.1:port, model A)  ← crashes here hurt only model A
        └── llama-server (127.0.0.1:port, model B)
```

## Requirements

- DeepSeek Harness 0.3.0 (`>= 0.3.0-0 < 0.3.1-0`, so 0.3.0 prereleases such as `0.3.0-rc.1` work too), with Node.js `^22.19.0` or `>= 24.0.0`.
- To build the engine: CMake and the Xcode command line tools on macOS. For models from Hugging Face, Homebrew's `openssl@3` is linked statically so downloads can use HTTPS.
- Enough memory (or VRAM) for the model. GGUF models are memory-mapped, so a model can be larger than free RAM, but it will be slow.

The engine has been built and tested on macOS (Apple silicon). The scripts have Linux and Windows paths, but no prebuilt engines are published yet.

## Installation

### 1. Build the engine

```bash
node scripts/engine.mjs sync --from /path/to/llama.cpp
node scripts/engine.mjs build
```

- `sync --from` copies the git-tracked files from an existing llama.cpp checkout. It never copies `models/` or touches any model file. The checkout's commit must match `engine/engine.lock.json`; pass `--update-lock` to move the pin.
- Without `--from`, `sync` downloads the pinned source archive from GitHub.
- `build` writes the engine to `engine/bin/<platform>-<arch>/llama-server` and verifies that it links only operating-system libraries. Use `--jobs N` to limit parallelism, or pass extra CMake arguments after `--` (for example `-- -DGGML_CUDA=ON`).
- `node scripts/engine.mjs status` shows what has been built.

You can also skip the bundled engine and point the plugin at any `llama-server` under **Advanced** on the settings page.

### 2. Install the plugin into DSH

Open the Plugins page in DSH and install this folder from its local path (`link:`). `lib/` is committed, so nothing has to be compiled during installation.

## Settings

Open the plugin from the **Plugins** page in the web UI. The same settings also appear at the bottom of **Settings → Models** as **Local models (llama.cpp)**; both places edit the same values.

### Engine

Shows the engine's version, commit and whether it supports HTTPS. If no engine has been built, the page shows the commands to run. Advanced options:

- **Engine path** — leave empty to use the plugin's own engine.
- **Model cache** — leave empty to use the standard Hugging Face cache (`~/.cache/huggingface/hub`). It is shared with the llama.cpp command line, so models you already downloaded are not downloaded again.
- **Log directory** — leave empty to use `$DSH_HOME/plugin-data/dsh-llama-cpp/logs`, with one `<id>.log` per model.

### Model cards

The title bar carries the state and the buttons (start / stop / restart; starting can be cancelled).

| State | Meaning |
|---|---|
| Stopped | Not running |
| Downloading | Fetching from Hugging Face (llama.cpp only draws a progress bar in a terminal, so there is no percentage here) |
| Loading | Reading the model into memory |
| Running | Visible in the picker; the card shows the port, context size, slots and whether it can see images |
| Exited | Crashed or was killed; the card shows the reason, a suggestion and the log |

If you change a parameter while a model is running with the old one, the card says **"takes effect after restart"**. Editing settings never interrupts a running model.

Parameters are grouped into five sections and saved automatically 0.6 seconds after the last edit:

- **Basic** — name, model ID (used in the picker), source, and whether to start it with DSH.
  - *Local GGUF file*: for split models, pick the first shard (`…-00001-of-0000N.gguf`); for vision models, also pick the mmproj file. Paths may start with `~`.
  - *Hugging Face repository*: `user/repo:quant`, for example `unsloth/Qwen4-35B-A3B-GGUF:UD-IQ2_M`. You can choose **cache only, no network**, and whether to download the repository's mmproj when it has one.
- **Context and memory** — context size, GPU layers (auto / all / a number), automatic memory fitting, Flash Attention, KV cache types, load mode, slots, batch sizes and threads.
- **Sampling** — temperature, top-p, top-k, min-p, repeat penalty, presence penalty and seed; leave a field empty to use llama.cpp's default. There is also a default maximum output.
- **Template and thinking** — Jinja template, custom template, reasoning format, the server's default thinking setting, thinking budget, and the thinking options offered in the picker:
  - *Auto*: levels off / low / medium / high when the template reports level support, otherwise off / on.
  - *On / off*: sends `enable_thinking` per request.
  - *Levels*: sends `reasoning_effort` per request (`none` for off).
  - *None*: no thinking option in the picker; the server default applies.
- **Other** — extra arguments (appended to the command line verbatim), startup timeout, and deleting the model.

Only values that differ from llama.cpp's defaults are written to the command line, so **automatic memory fitting** (`--fit`) can still adjust everything else.

## Troubleshooting

After a model exits, its card shows:

- **The reason** — out of memory or VRAM, a llama.cpp assertion, model load failure, file not found, download failure, port in use, invalid arguments, load timeout, engine not found, segmentation fault, abort, or killed by the system.
- **A suggestion** — for example, "reduce the context size or the GPU layers".
- **The signal or exit code**, the log line that caused the problem, the last few dozen log lines and where the log file lives.

If a model crashes in the middle of a conversation, that request fails with "model exited" and the reason; it is not retried in a loop.

**A note on Mac memory:** on Apple silicon, VRAM is system memory, and macOS lets the GPU use only about 75% of it by default. When the model file is close to the machine's memory, keep **automatic memory fitting** on, leave GPU layers on `auto`, and start with a context of 16k–32k. Being killed by the system (`SIGKILL`) usually means it ran out of memory.

## Vision models

A vision model needs an mmproj (multimodal projector) file. For a local file source you provide the mmproj path yourself; for a Hugging Face source it is downloaded by default. A model accepts images in the picker only after the engine reports vision support. When it does not, an image is replaced with a short text description before it reaches the model.

## Development

```bash
npm run link-dev
npm test
```

- `link-dev` links TypeScript, vitest, React and the host packages from a neighboring DeepSeek Harness checkout into `node_modules`.
- `npm test` runs `node build.js` first (type-check, emit `lib/`, bundle and self-check the browser half), then the whole test suite. The tests use a fake `llama-server`: they never start a real engine, load a model or touch the network.

`lib/` is generated — change `src/` and run `node build.js`, never edit `lib/` by hand.

## License

MIT © 2026 Starfield. See [LICENSE](LICENSE). The compiled engine contains llama.cpp and other third-party code; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
