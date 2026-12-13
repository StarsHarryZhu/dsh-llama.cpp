/**
 * The `llama-cpp` model provider: lists the models that are running, describes
 * each one from its live `/props`, and streams calls to its llama-server.
 * @module dsh-llama-cpp/host/adapter
 */
import { randomUUID } from 'node:crypto';
import { attributionHeaders, LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm';
import { httpError, MODEL_EXITED_CODE, sseData, translate } from "./sse.js";
import { chatRequest, effortsOf, requestImageTarget, resolveThinking } from "./wire.js";
/** Output budget never exceeds this share of the context window. */
const MAX_OUTPUT_SHARE = 0.5;
function exitMessage(id, exit) {
    if (exit === undefined)
        return `llama.cpp model "${id}" is not running; start it on the settings page`;
    const how = exit.signal !== null ? `signal ${exit.signal}` : exit.code !== null ? `exit code ${exit.code}` : exit.reason;
    return `llama.cpp model "${id}" exited (${exit.reason}, ${how})${exit.detail === '' ? '' : `: ${exit.detail}`}`;
}
/** Provider adapter over the plugin's running llama-server processes. */
export class LlamaCppAdapter extends LlmAdapter {
    deps;
    fetchImpl;
    constructor(deps) {
        super();
        this.deps = deps;
        this.fetchImpl = deps.fetch ?? fetch;
    }
    providerInfo(provider) {
        return { id: provider, name: 'llama.cpp' };
    }
    providerRetryPolicy(_provider) {
        return undefined;
    }
    imageRequestPricing(_provider, _model) {
        return undefined;
    }
    // DSH 0.3 reads `maxImageBytes` and `imageTargetBytes`. `maxBytes` is ignored there; it only
    // satisfies the 0.2.2 typings the development toolchain still links (`scripts/link-dev.mjs`).
    imageRequestTarget(_provider, _model, image) {
        return { ...requestImageTarget(image), maxBytes: image.bytes };
    }
    listModels(provider) {
        return Promise.resolve(this.deps.listRunning().map(running => this.info(provider, running)));
    }
    resolveModel(provider, model, _signal) {
        const running = this.deps.running(model);
        if (running === undefined)
            return Promise.reject(new LlmError(exitMessage(model, this.deps.lastExit(model)), MODEL_EXITED_CODE));
        return Promise.resolve(this.info(provider, running));
    }
    async prepareCall(provider, model, signal) {
        signal?.throwIfAborted();
        const running = this.deps.running(model);
        if (running === undefined)
            throw new LlmError(exitMessage(model, this.deps.lastExit(model)), MODEL_EXITED_CODE);
        return { model: this.info(provider, running), stream: options => this.generate(options, running) };
    }
    stream(options) {
        const running = this.deps.running(options.model);
        if (running === undefined) {
            const message = exitMessage(options.model, this.deps.lastExit(options.model));
            return (async function* () { throw new LlmError(message, MODEL_EXITED_CODE); })();
        }
        return this.generate(options, running);
    }
    /** Exact metadata for one running model. */
    info(provider, running) {
        const { model, runtime } = running;
        const contextWindow = runtime.ctxPerSlot > 0 ? runtime.ctxPerSlot : Math.max(model.ctxSize, 4096);
        const efforts = effortsOf(resolveThinking(model.thinkingControl, runtime));
        return {
            provider,
            id: model.id,
            name: model.name,
            description: `llama.cpp · ${contextWindow.toLocaleString('en-US')} tokens${runtime.vision ? ' · vision' : ''}`,
            inputModalities: runtime.vision ? ['text', 'image'] : ['text'],
            context: { contextWindow },
            defaultMaxTokens: Math.max(1, Math.min(model.maxOutputTokens, Math.floor(contextWindow * MAX_OUTPUT_SHARE))),
            ...efforts === undefined ? {} : { reasoning: { efforts } },
        };
    }
    async *generate(options, running) {
        const current = this.deps.running(running.model.id);
        if (current === undefined || current.generation !== running.generation) {
            throw new LlmError(exitMessage(running.model.id, running.exit() ?? this.deps.lastExit(running.model.id)), MODEL_EXITED_CODE);
        }
        const info = this.info(options.provider, running);
        const body = await chatRequest(options, {
            model: running.model.id,
            vision: running.runtime.vision,
            thinking: resolveThinking(running.model.thinkingControl, running.runtime),
            defaultMaxTokens: info.defaultMaxTokens ?? running.model.maxOutputTokens,
            readImage: this.deps.readImage(),
        });
        let response;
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
            });
        }
        catch (error) {
            throw await this.transportError(error, options, running);
        }
        if (!response.ok)
            throw httpError(response.status, await response.text().catch(() => ''));
        if (response.body === null)
            throw new LlmError('llama.cpp returned no response body', 'EMPTY_RESPONSE');
        try {
            yield* translate(sseData(response.body), () => `call_${randomUUID().replaceAll('-', '').slice(0, 24)}`);
        }
        catch (error) {
            if (error instanceof LlmError && error.code !== 'TRANSPORT')
                throw error;
            throw await this.transportError(error, options, running);
        }
    }
    /** Classify a broken connection: an abort, a model that exited, or a plain transport failure. */
    async transportError(error, options, running) {
        if (options.signal?.aborted === true)
            return new LlmError('llama.cpp request aborted', 'ABORTED', { cause: error });
        // The socket usually closes a moment before the process's exit is observed.
        for (let waited = 0; waited < 1500 && running.exit() === undefined; waited += 100) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        const exit = running.exit();
        if (exit !== undefined)
            return new LlmError(exitMessage(running.model.id, exit), MODEL_EXITED_CODE, { cause: error });
        return new LlmError(`llama.cpp connection failed: ${error instanceof Error ? error.message : String(error)}`, 'TRANSPORT', { cause: error });
    }
}
