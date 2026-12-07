/**
 * Turn one model entry into the llama-server command line. Pure: the caller
 * supplies the port, the API key and the log file. Arguments llama.cpp would
 * default anyway are left out, so `--fit` can still adjust them.
 * @module dsh-llama-cpp/host/args
 */
import { createHash } from 'node:crypto';
import { expandHome } from "./engine.js";
/**
 * Split a command line the way a POSIX shell splits words: whitespace
 * separates, single quotes keep everything, double quotes keep everything but
 * backslash escapes, and a backslash outside quotes escapes the next character.
 * @param line - the text to split.
 * @returns the words.
 * @throws Error when a quote is left open.
 */
export function splitArgs(line) {
    const words = [];
    let word = '';
    let inWord = false;
    let quote;
    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (quote === "'") {
            if (char === "'")
                quote = undefined;
            else
                word += char;
        }
        else if (quote === '"') {
            if (char === '"')
                quote = undefined;
            else if (char === '\\' && i + 1 < line.length && '"\\$`'.includes(line[i + 1]))
                word += line[++i];
            else
                word += char;
        }
        else if (char === "'" || char === '"') {
            quote = char;
            inWord = true;
        }
        else if (char === '\\' && i + 1 < line.length) {
            word += line[++i];
            inWord = true;
        }
        else if (/\s/u.test(char)) {
            if (inWord)
                words.push(word);
            word = '';
            inWord = false;
        }
        else {
            word += char;
            inWord = true;
        }
    }
    if (quote !== undefined)
        throw new Error(`unclosed ${quote} quote in extra arguments`);
    if (inWord)
        words.push(word);
    return words;
}
/** Number formatting llama.cpp parses back exactly. */
function num(value) {
    return String(value);
}
/**
 * The arguments that come from the user's settings, without per-start values.
 * @param model - the model entry.
 * @returns arguments in a stable order.
 * @throws Error when the extra arguments cannot be split.
 */
export function modelArgs(model) {
    const args = ['--alias', model.id];
    if (model.source === 'file') {
        args.push('--model', expandHome(model.path));
        if (model.mmproj !== '')
            args.push('--mmproj', expandHome(model.mmproj));
    }
    else {
        args.push('--hf-repo', model.repo);
        if (!model.mmprojAuto)
            args.push('--no-mmproj');
        if (model.offline)
            args.push('--offline');
    }
    if (model.ctxSize > 0)
        args.push('--ctx-size', num(model.ctxSize));
    if (model.gpuLayers !== 'auto')
        args.push('--n-gpu-layers', model.gpuLayers);
    if (!model.fit)
        args.push('--fit', 'off');
    if (model.flashAttn !== 'auto')
        args.push('--flash-attn', model.flashAttn);
    if (model.cacheTypeK !== 'f16')
        args.push('--cache-type-k', model.cacheTypeK);
    if (model.cacheTypeV !== 'f16')
        args.push('--cache-type-v', model.cacheTypeV);
    if (model.loadMode !== 'auto')
        args.push('--load-mode', model.loadMode);
    if (model.parallel !== -1)
        args.push('--parallel', num(model.parallel));
    if (model.batchSize > 0)
        args.push('--batch-size', num(model.batchSize));
    if (model.ubatchSize > 0)
        args.push('--ubatch-size', num(model.ubatchSize));
    if (model.threads > 0)
        args.push('--threads', num(model.threads));
    if (model.temp !== null)
        args.push('--temp', num(model.temp));
    if (model.topP !== null)
        args.push('--top-p', num(model.topP));
    if (model.topK !== null)
        args.push('--top-k', num(model.topK));
    if (model.minP !== null)
        args.push('--min-p', num(model.minP));
    if (model.repeatPenalty !== null)
        args.push('--repeat-penalty', num(model.repeatPenalty));
    if (model.presencePenalty !== null)
        args.push('--presence-penalty', num(model.presencePenalty));
    if (model.seed !== null)
        args.push('--seed', num(model.seed));
    if (!model.jinja)
        args.push('--no-jinja');
    if (model.chatTemplate !== '')
        args.push('--chat-template', model.chatTemplate);
    if (model.chatTemplateFile !== '')
        args.push('--chat-template-file', expandHome(model.chatTemplateFile));
    if (model.reasoningFormat !== 'auto')
        args.push('--reasoning-format', model.reasoningFormat);
    if (model.reasoning !== 'auto')
        args.push('--reasoning', model.reasoning);
    if (model.reasoningBudget !== -1)
        args.push('--reasoning-budget', num(model.reasoningBudget));
    args.push(...splitArgs(model.extraArgs));
    return args;
}
/**
 * Build the full launch for one start.
 * @param model - the model entry.
 * @param globals - the global settings.
 * @param facts - this start's port, key and log file.
 * @returns arguments after the executable and environment entries to add.
 */
export function buildLaunch(model, globals, facts) {
    const args = [
        '--host', '127.0.0.1',
        '--port', String(facts.port),
        '--no-webui',
        '--log-file', facts.logFile,
        '--log-colors', 'off',
        ...modelArgs(model),
    ];
    // The key goes through the environment, so it does not show in the process list.
    const env = { LLAMA_API_KEY: facts.apiKey };
    if (globals.modelsDir !== '')
        env.LLAMA_CACHE = expandHome(globals.modelsDir);
    return { args, env };
}
/**
 * Fingerprint the settings that need a restart to take effect.
 * @param model - the model entry.
 * @param globals - the global settings.
 * @returns a short stable hash; equal hashes mean the running process matches the settings.
 */
export function argsHash(model, globals) {
    let args;
    try {
        args = modelArgs(model);
    }
    catch (error) {
        args = [`invalid: ${String(error)}`];
    }
    return createHash('sha256').update(JSON.stringify([args, globals.modelsDir, globals.enginePath])).digest('hex').slice(0, 16);
}
