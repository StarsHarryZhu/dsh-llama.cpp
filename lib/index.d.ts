/**
 * dsh-llama-cpp: local llama.cpp models for DeepSeek Harness.
 *
 * Each configured model runs in its own llama-server process (the plugin's
 * own statically built engine), bound to 127.0.0.1 on a free port with a
 * random API key. The settings page starts and stops models through the
 * `request` field; the host reports back through the `status` field. Running
 * models appear in the model picker under the `llama-cpp` provider.
 * @module dsh-llama-cpp
 */
import type { Context, Volatile } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
export declare const name = "dsh-llama-cpp";
export declare const inject: string[];
/** The settings row; every field is live (`.get()` reads the current value). */
export interface Config {
    enginePath: Volatile<string>;
    modelsDir: Volatile<string>;
    logsDir: Volatile<string>;
    models: Volatile<unknown[]>;
    request?: Volatile<unknown>;
    status: Volatile<Record<string, unknown>>;
}
/** Every field is volatile: editing a setting never reloads the plugin, so running models keep running. */
export declare const Config: z<Config>;
/**
 * The plugin's data directory (`$DSH_HOME/plugin-data/dsh-llama-cpp`).
 * @returns an absolute path.
 */
export declare function dataDirectory(): string;
/**
 * Wire the provider, the model processes and the settings row.
 * @param ctx - the plugin context.
 * @param config - the loaded config; volatile fields are read live.
 */
export declare function apply(ctx: Context, config: Config): void;
