/**
 * Settings vocabulary shared by the host and the settings page: identifiers,
 * the stored model entry, its defaults, and the readers that turn whatever is
 * stored in the settings row into complete, validated values.
 * @module dsh-llama-cpp/shared/settings
 */
/** The settings row id and settings namespace (`cordis.patch.yml`). */
export declare const PLUGIN_ID = "dsh-llama-cpp";
/** The package name: the row's module specifier and the settings-page slot key. */
export declare const PACKAGE_NAME = "dsh-llama-cpp";
/** The model-provider route the plugin registers; selections are `{ provider: 'llama-cpp', model: <id> }`. */
export declare const PROVIDER = "llama-cpp";
/** Where a model's weights come from. */
export type SourceKind = 'file' | 'hf';
/** How the model picker offers thinking control for one model. */
export type ThinkingControl = 'auto' | 'none' | 'toggle' | 'levels';
/** One model entry, exactly as stored in the `models` setting (every field present after {@link readModel}). */
export interface ModelSettings {
    /** Model id in the picker; lower-case letters, digits, `.`, `_` and `-`. */
    id: string;
    /** Display name in the picker. */
    name: string;
    source: SourceKind;
    /** `source: 'file'`: the GGUF file (the first shard of a split model). */
    path: string;
    /** `source: 'hf'`: `user/repo[:quant]`, resolved through the Hugging Face cache. */
    repo: string;
    /** `source: 'file'`: multimodal projector GGUF; empty for none. */
    mmproj: string;
    /** `source: 'hf'`: download and use the repository's projector when it has one. */
    mmprojAuto: boolean;
    /** `source: 'hf'`: use the cache only, never the network. */
    offline: boolean;
    /** Start this model when DSH starts. */
    autoStart: boolean;
    /** Context size in tokens; 0 uses the model's own. */
    ctxSize: number;
    /** GPU layers: `auto`, `all`, or a number. */
    gpuLayers: string;
    /** Let llama.cpp shrink unset arguments until the model fits in memory. */
    fit: boolean;
    flashAttn: 'auto' | 'on' | 'off';
    cacheTypeK: string;
    cacheTypeV: string;
    loadMode: string;
    /** Server slots (concurrent requests); the context is shared between them. */
    parallel: number;
    /** Logical batch size; 0 keeps llama.cpp's default. */
    batchSize: number;
    /** Physical batch size; 0 keeps llama.cpp's default. */
    ubatchSize: number;
    /** CPU threads; -1 lets llama.cpp choose. */
    threads: number;
    /** Sampling defaults; `null` keeps llama.cpp's default. */
    temp: number | null;
    topP: number | null;
    topK: number | null;
    minP: number | null;
    repeatPenalty: number | null;
    presencePenalty: number | null;
    seed: number | null;
    /** Default output budget DSH asks for; capped below the context window. */
    maxOutputTokens: number;
    jinja: boolean;
    /** Built-in template name or inline template; empty uses the model's. */
    chatTemplate: string;
    /** Template file path; empty for none. */
    chatTemplateFile: string;
    reasoningFormat: 'auto' | 'deepseek' | 'deepseek-legacy' | 'none';
    reasoning: 'auto' | 'on' | 'off';
    /** Thinking token budget; -1 is unlimited. */
    reasoningBudget: number;
    thinkingControl: ThinkingControl;
    /** More llama-server arguments, split like a shell command line. */
    extraArgs: string;
    /** Seconds to wait for the model to load (download time not counted). */
    startupTimeoutSec: number;
}
/** Values a new model entry starts with. */
export declare const MODEL_DEFAULTS: ModelSettings;
/** KV cache types llama.cpp accepts. */
export declare const CACHE_TYPES: readonly ["f32", "f16", "bf16", "f8_e4m3", "q8_0", "q4_0", "q4_1", "iq4_nl", "q5_0", "q5_1"];
/** Model loading modes llama.cpp accepts. */
export declare const LOAD_MODES: readonly ["auto", "none", "mmap", "mlock", "mmap+mlock"];
/** Global settings: everything but the model list and the page↔host fields. */
export interface GlobalSettings {
    /** llama-server to run instead of the plugin's own engine; empty uses the engine. */
    enginePath: string;
    /** Hugging Face cache for `hf` sources; empty uses the standard cache shared with llama.cpp. */
    modelsDir: string;
    /** Server log directory; empty uses the plugin's data directory. */
    logsDir: string;
}
export declare const GLOBAL_DEFAULTS: GlobalSettings;
/** What the settings page asks the host to do. */
export interface ModelRequest {
    action: 'start' | 'stop' | 'restart';
    modelId: string;
    /** Unique per request; the host acts on each nonce once. */
    nonce: string;
}
/**
 * Check a model id.
 * @param id - candidate id.
 * @returns whether the picker can use it.
 */
export declare function validModelId(id: string): boolean;
/**
 * Turn a display name into a model id.
 * @param name - display name or file name.
 * @returns a valid id, or `model` when nothing usable remains.
 */
export declare function slugify(name: string): string;
/**
 * Read one stored model entry, filling defaults and dropping invalid values.
 * @param value - one element of the stored `models` array.
 * @returns the complete entry, or undefined when it has no valid id.
 */
export declare function readModel(value: unknown): ModelSettings | undefined;
/**
 * Read the stored model list; entries without a valid id and repeated ids are dropped.
 * @param value - the stored `models` setting.
 * @returns complete entries in stored order.
 */
export declare function readModels(value: unknown): ModelSettings[];
/**
 * Read the global settings.
 * @param values - the stored row values.
 * @returns complete global settings.
 */
export declare function readGlobals(values: Record<string, unknown>): GlobalSettings;
/**
 * Read the page's latest request.
 * @param value - the stored `request` setting.
 * @returns the request, or undefined when it is missing or malformed.
 */
export declare function readRequest(value: unknown): ModelRequest | undefined;
/**
 * Why a model entry cannot start, if it cannot.
 * @param model - the entry.
 * @returns a stable problem code, or undefined when the entry is complete.
 */
export declare function modelProblem(model: ModelSettings): 'no-path' | 'no-repo' | undefined;
