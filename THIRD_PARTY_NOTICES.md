# Third-party notices

This package does not ship a compiled engine. `scripts/engine.mjs build` compiles one on your machine from the llama.cpp source pinned in `engine/engine.lock.json` (tag b13041, commit 56354d960f6da37d0de1d52f3cc5254b24298423). The resulting `llama-server` contains the following software.

## llama.cpp and ggml

https://github.com/ggml-org/llama.cpp

```
MIT License

Copyright (c) 2023-2026 The ggml authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Libraries vendored by llama.cpp

Their full license texts are in the synced source under `engine/llama.cpp/vendor/` and `engine/llama.cpp/licenses/`.

| Library | License |
|---|---|
| cpp-httplib (yhirose) | MIT |
| nlohmann/json (Niels Lohmann) | MIT |
| stb_image (Sean Barrett) | Public domain or MIT |
| miniaudio (David Reid) | Public domain or MIT-0 |
| subprocess.h (sheredom) | Unlicense |
| xxHash (Yann Collet) | BSD 2-Clause |
| rotate-bits | MIT |
| sha1, sha256 | Public domain |

## OpenSSL

When static OpenSSL is found at build time, it is linked into the engine for HTTPS downloads from Hugging Face. OpenSSL 3 is licensed under the Apache License 2.0: https://www.openssl.org/source/license.html. Without it the engine is built with `-DLLAMA_OPENSSL=OFF` and contains no OpenSSL code.
