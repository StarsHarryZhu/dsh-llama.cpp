/**
 * Locate the llama-server that runs the models: the plugin's own engine
 * (`engine/bin/<platform>-<arch>/`, built by `scripts/engine.mjs`) unless the
 * settings name another executable.
 * @module dsh-llama-cpp/host/engine
 */
import type { EngineStatus } from '../shared/status.ts';
/** The plugin's root: `lib/host` and `src/host` both sit two levels below it. */
export declare const PLUGIN_ROOT: string;
/**
 * Where the plugin's own engine lives for this platform.
 * @param root - the plugin root.
 * @returns the engine directory.
 */
export declare function bundledEngineDir(root?: string): string;
/**
 * Expand a leading `~` to the home directory.
 * @param path - a path from the settings.
 * @returns the expanded path.
 */
export declare function expandHome(path: string): string;
/**
 * Describe the engine the settings select.
 * @param enginePath - the `enginePath` setting; empty selects the plugin's own engine.
 * @param root - the plugin root.
 * @returns where it is, whether it can run, and what `engine.json` says about it.
 */
export declare function locateEngine(enginePath: string, root?: string): EngineStatus;
