/**
 * Settings vocabulary shared by the host and the settings page: identifiers,
 * the stored model entry, its defaults, and the readers that turn whatever is
 * stored in the settings row into complete, validated values.
 * @module dsh-llama-cpp/shared/settings
 */
/** The settings row id and settings namespace (`cordis.patch.yml`). */
export const PLUGIN_ID = 'dsh-llama-cpp';
/** The package name: the row's module specifier and the settings-page slot key. */
export const PACKAGE_NAME = 'dsh-llama-cpp';
/** The model-provider route the plugin registers; selections are `{ provider: 'llama-cpp', model: <id> }`. */
export const PROVIDER = 'llama-cpp';
/** Values a new model entry starts with. */
export const MODEL_DEFAULTS = {
    id: '',
    name: '',
    source: 'file',
    path: '',
    repo: '',
    mmproj: '',
    mmprojAuto: true,
    offline: false,
    autoStart: false,
    ctxSize: 32768,
    gpuLayers: 'auto',
    fit: true,
    flashAttn: 'auto',
    cacheTypeK: 'f16',
    cacheTypeV: 'f16',
    loadMode: 'auto',
    parallel: 1,
    batchSize: 0,
    ubatchSize: 0,
    threads: -1,
    temp: null,
    topP: null,
    topK: null,
    minP: null,
    repeatPenalty: null,
    presencePenalty: null,
    seed: null,
    maxOutputTokens: 8192,
    jinja: true,
    chatTemplate: '',
    chatTemplateFile: '',
    reasoningFormat: 'auto',
    reasoning: 'auto',
    reasoningBudget: -1,
    thinkingControl: 'auto',
    extraArgs: '',
    startupTimeoutSec: 600,
};
/** KV cache types llama.cpp accepts. */
export const CACHE_TYPES = ['f32', 'f16', 'bf16', 'f8_e4m3', 'q8_0', 'q4_0', 'q4_1', 'iq4_nl', 'q5_0', 'q5_1'];
/** Model loading modes llama.cpp accepts. */
export const LOAD_MODES = ['auto', 'none', 'mmap', 'mlock', 'mmap+mlock'];
export const GLOBAL_DEFAULTS = { enginePath: '', modelsDir: '', logsDir: '' };
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/u;
/**
 * Check a model id.
 * @param id - candidate id.
 * @returns whether the picker can use it.
 */
export function validModelId(id) {
    return ID_PATTERN.test(id);
}
/**
 * Turn a display name into a model id.
 * @param name - display name or file name.
 * @returns a valid id, or `model` when nothing usable remains.
 */
export function slugify(name) {
    const slug = name.toLowerCase().replace(/\.gguf$/u, '').replace(/[^a-z0-9._-]+/gu, '-').replace(/^[-._]+|[-._]+$/gu, '').slice(0, 64);
    return slug === '' ? 'model' : slug;
}
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
function pick(value, allowed, fallback) {
    return typeof value === 'string' && allowed.includes(value) ? value : fallback;
}
function int(value, fallback, min, max = Number.MAX_SAFE_INTEGER) {
    return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}
function nonZero(value, fallback) {
    return value === 0 ? fallback : value;
}
function optionalNumber(value, min, max) {
    return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
}
function text(value, fallback = '') {
    return typeof value === 'string' ? value : fallback;
}
function flag(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
}
/**
 * Read one stored model entry, filling defaults and dropping invalid values.
 * @param value - one element of the stored `models` array.
 * @returns the complete entry, or undefined when it has no valid id.
 */
export function readModel(value) {
    if (!isRecord(value) || typeof value.id !== 'string' || !validModelId(value.id))
        return undefined;
    const d = MODEL_DEFAULTS;
    const gpuLayers = text(value.gpuLayers, d.gpuLayers).trim();
    return {
        id: value.id,
        name: text(value.name).trim() || value.id,
        source: pick(value.source, ['file', 'hf'], d.source),
        path: text(value.path).trim(),
        repo: text(value.repo).trim(),
        mmproj: text(value.mmproj).trim(),
        mmprojAuto: flag(value.mmprojAuto, d.mmprojAuto),
        offline: flag(value.offline, d.offline),
        autoStart: flag(value.autoStart, d.autoStart),
        ctxSize: int(value.ctxSize, d.ctxSize, 0),
        gpuLayers: gpuLayers === 'auto' || gpuLayers === 'all' || /^\d+$/u.test(gpuLayers) ? gpuLayers : d.gpuLayers,
        fit: flag(value.fit, d.fit),
        flashAttn: pick(value.flashAttn, ['auto', 'on', 'off'], d.flashAttn),
        cacheTypeK: pick(value.cacheTypeK, CACHE_TYPES, 'f16'),
        cacheTypeV: pick(value.cacheTypeV, CACHE_TYPES, 'f16'),
        loadMode: pick(value.loadMode, LOAD_MODES, 'auto'),
        parallel: nonZero(int(value.parallel, d.parallel, -1, 64), d.parallel),
        batchSize: int(value.batchSize, d.batchSize, 0),
        ubatchSize: int(value.ubatchSize, d.ubatchSize, 0),
        threads: nonZero(int(value.threads, d.threads, -1, 1024), d.threads),
        temp: optionalNumber(value.temp, 0, 5),
        topP: optionalNumber(value.topP, 0, 1),
        topK: optionalNumber(value.topK, 0, 100000),
        minP: optionalNumber(value.minP, 0, 1),
        repeatPenalty: optionalNumber(value.repeatPenalty, 0, 5),
        presencePenalty: optionalNumber(value.presencePenalty, -5, 5),
        seed: optionalNumber(value.seed, -1, Number.MAX_SAFE_INTEGER),
        maxOutputTokens: int(value.maxOutputTokens, d.maxOutputTokens, 1),
        jinja: flag(value.jinja, d.jinja),
        chatTemplate: text(value.chatTemplate).trim(),
        chatTemplateFile: text(value.chatTemplateFile).trim(),
        reasoningFormat: pick(value.reasoningFormat, ['auto', 'deepseek', 'deepseek-legacy', 'none'], d.reasoningFormat),
        reasoning: pick(value.reasoning, ['auto', 'on', 'off'], d.reasoning),
        reasoningBudget: int(value.reasoningBudget, d.reasoningBudget, -1),
        thinkingControl: pick(value.thinkingControl, ['auto', 'none', 'toggle', 'levels'], d.thinkingControl),
        extraArgs: text(value.extraArgs),
        startupTimeoutSec: int(value.startupTimeoutSec, d.startupTimeoutSec, 10),
    };
}
/**
 * Read the stored model list; entries without a valid id and repeated ids are dropped.
 * @param value - the stored `models` setting.
 * @returns complete entries in stored order.
 */
export function readModels(value) {
    if (!Array.isArray(value))
        return [];
    const seen = new Set();
    const models = [];
    for (const entry of value) {
        const model = readModel(entry);
        if (model === undefined || seen.has(model.id))
            continue;
        seen.add(model.id);
        models.push(model);
    }
    return models;
}
/**
 * Read the global settings.
 * @param values - the stored row values.
 * @returns complete global settings.
 */
export function readGlobals(values) {
    return {
        enginePath: text(values.enginePath).trim(),
        modelsDir: text(values.modelsDir).trim(),
        logsDir: text(values.logsDir).trim(),
    };
}
/**
 * Read the page's latest request.
 * @param value - the stored `request` setting.
 * @returns the request, or undefined when it is missing or malformed.
 */
export function readRequest(value) {
    if (!isRecord(value))
        return undefined;
    const { action, modelId, nonce } = value;
    if (action !== 'start' && action !== 'stop' && action !== 'restart')
        return undefined;
    if (typeof modelId !== 'string' || typeof nonce !== 'string' || nonce === '')
        return undefined;
    return { action, modelId, nonce };
}
/**
 * Why a model entry cannot start, if it cannot.
 * @param model - the entry.
 * @returns a stable problem code, or undefined when the entry is complete.
 */
export function modelProblem(model) {
    if (model.source === 'file' && model.path === '')
        return 'no-path';
    if (model.source === 'hf' && model.repo === '')
        return 'no-repo';
    return undefined;
}
