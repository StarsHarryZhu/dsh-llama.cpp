/**
 * Turn one model entry into the llama-server command line. Pure: the caller
 * supplies the port, the API key and the log file. Arguments llama.cpp would
 * default anyway are left out, so `--fit` can still adjust them.
 * @module dsh-llama-cpp/host/args
 */
import type { GlobalSettings, ModelSettings } from '../shared/settings.ts';
/** Per-start values that are not settings. */
export interface LaunchFacts {
    port: number;
    apiKey: string;
    logFile: string;
}
/** A complete launch: arguments after the executable, and environment entries to add. */
export interface Launch {
    args: string[];
    env: Record<string, string>;
}
/**
 * Split a command line the way a POSIX shell splits words: whitespace
 * separates, single quotes keep everything, double quotes keep everything but
 * backslash escapes, and a backslash outside quotes escapes the next character.
 * @param line - the text to split.
 * @returns the words.
 * @throws Error when a quote is left open.
 */
export declare function splitArgs(line: string): string[];
/**
 * The arguments that come from the user's settings, without per-start values.
 * @param model - the model entry.
 * @returns arguments in a stable order.
 * @throws Error when the extra arguments cannot be split.
 */
export declare function modelArgs(model: ModelSettings): string[];
/**
 * Build the full launch for one start.
 * @param model - the model entry.
 * @param globals - the global settings.
 * @param facts - this start's port, key and log file.
 * @returns arguments after the executable and environment entries to add.
 */
export declare function buildLaunch(model: ModelSettings, globals: GlobalSettings, facts: LaunchFacts): Launch;
/**
 * Fingerprint the settings that need a restart to take effect.
 * @param model - the model entry.
 * @param globals - the global settings.
 * @returns a short stable hash; equal hashes mean the running process matches the settings.
 */
export declare function argsHash(model: ModelSettings, globals: GlobalSettings): string;
