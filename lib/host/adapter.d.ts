/**
 * The `llama-cpp` model provider: lists the models that are running, describes
 * each one from its live `/props`, and streams calls to its llama-server.
 * @module dsh-llama-cpp/host/adapter
 */
import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, PreparedAdapterCall, StreamChunk } from '@deepseek-ai/dsh-llm';
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment';
import type { RunningModel } from './manager.ts';
import { type ImageReader } from './wire.ts';
import type { ExitInfo } from '../shared/status.ts';
/** What the adapter needs from the plugin. */
export interface AdapterDeps {
    running: (id: string) => RunningModel | undefined;
    listRunning: () => RunningModel[];
    /** The most recent exit of a model, to explain a failed call. */
    lastExit: (id: string) => ExitInfo | undefined;
    /** Reads request images; absent when no attachment service is mounted. */
    readImage: () => ImageReader | undefined;
    fetch?: typeof fetch;
}
/** Provider adapter over the plugin's running llama-server processes. */
export declare class LlamaCppAdapter extends LlmAdapter {
    private readonly deps;
    private readonly fetchImpl;
    constructor(deps: AdapterDeps);
    providerInfo(provider: string): LlmProviderInfo;
    providerRetryPolicy(_provider: string): undefined;
    imageRequestPricing(_provider: string, _model: string): undefined;
    imageRequestTarget(_provider: string, _model: string, image: ImageAttachmentRef): {
        width: number;
        height: number;
        maxBytes: number;
    };
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<PreparedAdapterCall>;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
    /** Exact metadata for one running model. */
    private info;
    private generate;
    /** Classify a broken connection: an abort, a model that exited, or a plain transport failure. */
    private transportError;
}
