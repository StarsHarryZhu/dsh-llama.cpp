# dsh-llama.cpp

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**在本机运行 GGUF 模型，像其他模型一样在 DeepSeek Harness 里使用。**

[English](README.md) · 简体中文

dsh-llama.cpp 是一个 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 插件，用 [llama.cpp](https://github.com/ggml-org/llama.cpp) 在本机运行 GGUF 模型。它注册服务商 `llama-cpp`，让每个配置好的模型跑在自己的 `llama-server` 进程里，并把全部参数放进设置页。启动后的模型会出现在 DSH 的模型选择器里，支持流式输出、工具调用、思考控制和图片输入。

- **所有参数都在设置页**：每个模型一张卡片，可以单独启动、停止、重启。
- **选择器里只有已启动的模型**：启动后出现，停止或崩溃后消失。
- **崩溃只影响这个模型**：卡片上显示原因、信号和最后几十行日志，DSH 照常运行。
- **插件自带引擎**：从固定版本的 llama.cpp 源码编译一个静态的 `llama-server`，只依赖系统库。
- **模型该有的能力都有**：流式输出、工具调用、思考（开关或档位，按模型模板的能力自动提供）和图片输入（视觉模型）。

## 为什么每个模型都单独起进程

llama.cpp 是 C/C++ 程序。段错误、`GGML_ASSERT`、内存不够这类原生崩溃会直接结束**整个进程**，放在另一个线程里也一样，DSH 会跟着一起退出。所以本插件让每个模型跑在自己的 `llama-server` 进程里：

- 只监听 `127.0.0.1` 的一个空闲端口，带随机密钥（经环境变量传入，进程列表里看不到），关掉了网页界面，别的程序连不上。
- 进程由 DSH 的子进程服务启动，插件卸载或 DSH 退出时一起结束。
- 进程退出时，插件根据退出信号和日志判断原因（见下文「崩溃和排错」）。

```text
DeepSeek Harness
└── 服务商 llama-cpp
    └── 模型进程管理
        ├── llama-server (127.0.0.1:端口, 模型 A)  ← 这里崩溃只影响模型 A
        └── llama-server (127.0.0.1:端口, 模型 B)
```

## 环境要求

- DeepSeek Harness 0.3.0（`>= 0.3.0-0 < 0.3.1-0`，`0.3.0-rc.1` 这类 0.3.0 预览版也能用），Node.js `^22.19.0` 或 `>= 24.0.0`。
- 编译引擎需要 CMake 和 Xcode 命令行工具（macOS）。想从 Hugging Face 下载模型，还需要 Homebrew 的 `openssl@3`（会静态链接进去，下载才能走 HTTPS）。
- 模型需要的内存（或显存）。GGUF 模型是内存映射的，模型比空闲内存大也能跑，只是会慢。

引擎在 macOS（Apple 芯片）上编译和测试过。脚本里有 Linux 和 Windows 的分支，但还没有发布预编译引擎。

## 安装

### 1. 编译引擎

```bash
node scripts/engine.mjs sync --from /path/to/llama.cpp
node scripts/engine.mjs build
```

- `sync --from` 从一份本地 llama.cpp 源码复制 git 跟踪的文件，不复制 `models/` 等目录，**不会碰任何模型文件**。这份源码的 commit 要和 `engine/engine.lock.json` 一致；想换版本就加 `--update-lock`。
- 不加 `--from` 会从 GitHub 下载锁定版本的源码包。
- `build` 把引擎放到 `engine/bin/<系统>-<架构>/llama-server`，并检查它只链接了系统库。可以加 `--jobs N`，或在 `--` 后面加额外的 CMake 参数（例如 `-- -DGGML_CUDA=ON`）。
- `node scripts/engine.mjs status` 查看已编译的引擎。

也可以不用自带引擎：在设置页「高级」里填一个 `llama-server` 的路径。

### 2. 装进 DSH

在 DSH 的插件页用本地路径（`link:`）安装这个文件夹。`lib/` 已经编译好并提交，安装时不需要再编译。

## 设置页

在网页「插件」页打开本插件。同样的设置也在「设置 → 模型」页底部的「本地模型（llama.cpp）」里，两处是同一份设置，改哪边都一样。

### 引擎

显示版本、commit、是否支持 HTTPS。没有编译时显示要运行的命令。高级选项：

- **引擎路径**：留空用插件自带的引擎。
- **模型缓存目录**：留空用标准的 Hugging Face 缓存（`~/.cache/huggingface/hub`），和 llama.cpp 命令行共用，已经下载过的模型不会重新下载。
- **日志目录**：留空用 `$DSH_HOME/plugin-data/dsh-llama-cpp/logs`，每个模型一个 `<id>.log`。

### 模型卡片

标题栏是状态和按钮（启动 / 停止 / 重启，启动中可以取消）。

| 状态 | 含义 |
|---|---|
| 已停止 | 没在运行 |
| 下载中 | 正从 Hugging Face 下载（llama.cpp 只在终端里画进度条，所以这里没有百分比） |
| 加载中 | 正把模型读进内存 |
| 运行中 | 已出现在选择器里；卡片上显示端口、上下文长度、槽位数、是否能看图 |
| 已退出 | 崩溃或被结束；卡片上显示原因、建议和日志 |

参数改过但模型还在用旧参数运行时，卡片会提示「重启后生效」。改设置不会打断正在运行的模型。

参数分五组，改完 0.6 秒自动保存：

- **基本**：名称、模型 ID（选择器里用的）、来源、DSH 启动时自动启动。
  - 本地 GGUF 文件：分片模型填第一个分片（`…-00001-of-0000N.gguf`）；视觉模型另填 mmproj 文件。路径可以用 `~` 开头。
  - Hugging Face 仓库：`user/repo:量化`，例如 `unsloth/Qwen4-35B-A3B-GGUF:UD-IQ2_M`。可以选「只用本地缓存，不联网」，以及仓库里有 mmproj 时是否一起下载。
- **上下文与显存**：上下文长度、GPU 层数（auto / all / 数字）、自动适配内存、Flash Attention、KV 缓存类型、加载方式、槽位数、批大小、线程数。
- **采样**：温度、top-p、top-k、min-p、重复惩罚、出现惩罚、随机种子；留空用 llama.cpp 的默认值。另有「默认最大输出」。
- **模板与思考**：Jinja 模板、自定义模板、思考格式、服务器默认是否思考、思考预算，以及选择器里的思考选项：
  - 自动：模板报告支持档位就给 off / low / medium / high，只支持开关就给 off / on。
  - 开 / 关：按请求传 `enable_thinking`。
  - 档位：按请求传 `reasoning_effort`（off 传 `none`）。
  - 不提供：选择器里没有思考选项，用服务器默认。
- **其他**：额外参数（原样加在命令行后面）、加载时限、删除模型。

只有和 llama.cpp 默认值不同的参数才会写进命令行，这样「自动适配内存」（`--fit`）还能调整其余参数。

## 崩溃和排错

模型退出后，卡片上显示：

- **原因**：内存或显存不够、llama.cpp 断言失败、模型加载失败、找不到文件、下载失败、端口被占用、参数有误、加载超时、找不到引擎、段错误、程序中止、被系统结束。
- **建议**：例如「调小上下文长度或 GPU 层数」。
- **信号或退出码**、引起问题的那一行日志、最后几十行日志和日志文件的位置。

对话中途模型崩溃时，这次请求报「模型已退出」并带上原因，不会反复重试。

**Mac 内存提示**：Apple 芯片的显存就是内存，macOS 默认只让 GPU 用大约 75%。模型文件接近内存大小时，保持「自动适配内存」开启、GPU 层数用 auto，上下文从 16k–32k 起步；被系统直接结束（`SIGKILL`）通常就是内存不够。

## 图片

视觉模型需要 mmproj（视觉投影文件）。本地文件来源要自己填 mmproj 路径；Hugging Face 来源默认会一起下载。引擎报告支持视觉后，选择器里的这个模型才接受图片。不支持时，图片会换成一段说明文字发给模型。

## 开发

```bash
npm run link-dev
npm test
```

- `link-dev` 从旁边的 DeepSeek Harness 源码把 TypeScript、vitest、React 和宿主包链接进 `node_modules`。
- `npm test` 先 `node build.js`（类型检查、生成 `lib/`、打包并自检网页端），再跑全部测试。测试用一个假的 `llama-server`，不会启动真实引擎、不加载模型、不联网。

`lib/` 是生成出来的：改 `src/` 再跑 `node build.js`，不要手改 `lib/`。

## 许可

MIT © 2026 Starfield，见 [LICENSE](LICENSE)。编译出的引擎包含 llama.cpp 等第三方代码，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
