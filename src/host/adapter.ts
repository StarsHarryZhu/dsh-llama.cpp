/**
 * The `llama-cpp` model provider: lists the models that are running, describes
 * each one from its live `/props`, and streams calls to its llama-server.
 * @module dsh-llama-cpp/host/adapter
 */

import { randomUUID } from 'node:crypto'
import { attributionHeaders, LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions,
  LlmModelInfo,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  PreparedAdapterCall,
  StreamChunk,
} from '@deepseek-ai/dsh-llm'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { RunningModel } from './manager.ts'
import { httpError, MODEL_EXITED_CODE, sseData, translate } from './sse.ts'
import { chatRequest, effortsOf, requestImageTarget, resolveThinking, type ImageReader, type ImageRequestTarget } from './wire.ts'
import type { ExitInfo } from '../shared/status.ts'

/** What the adapter needs from the plugin. */
export interface AdapterDeps {
  running: (id: string) => RunningModel | undefined
  listRunning: () => RunningModel[]
  /** The most recent exit of a model, to explain a failed call. */
  lastExit: (id: string) => ExitInfo | undefined
  /** Reads request images; absent when no attachment service is mounted. */
  readImage: () => ImageReader | undefined
  fetch?: typeof fetch
}

/** Output budget never exceeds this share of the context window. */
const MAX_OUTPUT_SHARE = 0.5

function exitMessage(id: string, exit: ExitInfo | undefined): string {
  if (exit === undefined) return `llama.cpp model "${id}" is not running; start it on the settings page`
  const how = exit.signal !== null ? `signal ${exit.signal}` : exit.code !== null ? `exit code ${exit.code}` : exit.reason
  return `llama.cpp model "${id}" exited (${exit.reason}, ${how})${exit.detail === '' ? '' : `: ${exit.detail}`}`
}

/** Provider adapter over the plugin's running llama-server processes. */
export class LlamaCppAdapter extends LlmAdapter {
  private readonly fetchImpl: typeof fetch

  constructor(private readonly deps: AdapterDeps) {
    super()
    this.fetchImpl = deps.fetch ?? fetch
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: 'llama.cpp' }
  }

  override providerRetryPolicy(_provider: string): undefined {
    return undefined
  }

  override imageRequestPricing(_provider: string, _model: string): undefined {
    return undefined
  }

  // DSH 0.3 reads `maxImageBytes` and `imageTargetBytes`. `maxBytes` is ignored there; it only
  // satisfies the 0.2.2 typings the development toolchain still links (`scripts/link-dev.mjs`).
  override imageRequestTarget(_provider: string, _model: string, image: ImageAttachmentRef): ImageRequestTarget & { maxBytes: number } {
    return { ...requestImageTarget(image), maxBytes: image.bytes }
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve(this.deps.listRunning().map(running => this.info(provider, running)))
  }

  override resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    const running = this.deps.running(model)
    if (running === undefined) return Promise.reject(new LlmError(exitMessage(model, this.deps.lastExit(model)), MODEL_EXITED_CODE))
    return Promise.resolve(this.info(provider, running))
  }

  override async prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<PreparedAdapterCall> {
    signal?.throwIfAborted()
    const running = this.deps.running(model)
    if (running === undefined) throw new LlmError(exitMessage(model, this.deps.lastExit(model)), MODEL_EXITED_CODE)
    return { model: this.info(provider, running), stream: options => this.generate(options, running) }
  }

  stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const running = this.deps.running(options.model)
    if (running === undefined) {
      const message = exitMessage(options.model, this.deps.lastExit(options.model))
      return (async function* (): AsyncGenerator<StreamChunk> { throw new LlmError(message, MODEL_EXITED_CODE) })()
    }
    return this.generate(options, running)
  }

  /** Exact metadata for one running model. */
  private info(provider: string, running: RunningModel): LlmResolvedModelInfo {
    const { model, runtime } = running
    const contextWindow = runtime.ctxPerSlot > 0 ? runtime.ctxPerSlot : Math.max(model.ctxSize, 4096)
    const efforts = effortsOf(resolveThinking(model.thinkingControl, runtime))
    return {
      provider,
      id: model.id,
      name: model.name,
      description: `llama.cpp · ${contextWindow.toLocaleString('en-US')} tokens${runtime.vision ? ' · vision' : ''}`,
      inputModalities: runtime.vision ? ['text', 'image'] : ['text'],
      context: { contextWindow },
      defaultMaxTokens: Math.max(1, Math.min(model.maxOutputTokens, Math.floor(contextWindow * MAX_OUTPUT_SHARE))),
      ...efforts === undefined ? {} : { reasoning: { efforts } },
    }
  }

  private async *generate(options: GenerateOptions, running: RunningModel): AsyncGenerator<StreamChunk> {
    const current = this.deps.running(running.model.id)
    if (current === undefined || current.generation !== running.generation) {
      throw new LlmError(exitMessage(running.model.id, running.exit() ?? this.deps.lastExit(running.model.id)), MODEL_EXITED_CODE)
    }
    const info = this.info(options.provider, running)
    const body = await chatRequest(options, {
      model: running.model.id,
      vision: running.runtime.vision,
      thinking: resolveThinking(running.model.thinkingControl, running.runtime),
      defaultMaxTokens: info.defaultMaxTokens ?? running.model.maxOutputTokens,
      readImage: this.deps.readImage(),
    })
    let response: Response
    try {
      response = await this.fetchImpl(`${running.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          ...attributionHeaders(),
          'content-type': 'application/json',
          accept: 'text/event-stream',
          authorization: `Bearer ${running.apiKey}`,
        },
        body: JSON.stringify(body),
        ...options.signal === undefined ? {} : { signal: options.signal },
      })
    } catch (error) {
      throw await this.transportError(error, options, running)
    }
    if (!response.ok) throw httpError(response.status, await response.text().catch(() => ''))
    if (response.body === null) throw new LlmError('llama.cpp returned no response body', 'EMPTY_RESPONSE')
    try {
      yield* translate(sseData(response.body), () => `call_${randomUUID().replaceAll('-', '').slice(0, 24)}`)
    } catch (error) {
      if (error instanceof LlmError && error.code !== 'TRANSPORT') throw error
      throw await this.transportError(error, options, running)
    }
  }

  /** Classify a broken connection: an abort, a model that exited, or a plain transport failure. */
  private async transportError(error: unknown, options: GenerateOptions, running: RunningModel): Promise<LlmError> {
    if (options.signal?.aborted === true) return new LlmError('llama.cpp request aborted', 'ABORTED', { cause: error })
    // The socket usually closes a moment before the process's exit is observed.
    for (let waited = 0; waited < 1500 && running.exit() === undefined; waited += 100) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    const exit = running.exit()
    if (exit !== undefined) return new LlmError(exitMessage(running.model.id, exit), MODEL_EXITED_CODE, { cause: error })
    return new LlmError(`llama.cpp connection failed: ${error instanceof Error ? error.message : String(error)}`, 'TRANSPORT', { cause: error })
  }
}
