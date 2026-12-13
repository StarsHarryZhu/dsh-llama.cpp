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
import { homedir } from 'node:os';
import { join } from 'node:path';
import z from '@deepseek-ai/schemastery';
import { LlamaCppAdapter } from "./host/adapter.js";
import { ModelManager } from "./host/manager.js";
import { outsideTransactions, SettingsWriter } from "./host/status-writer.js";
import { requestImageTarget } from "./host/wire.js";
import { PLUGIN_ID, PROVIDER, readGlobals, readModels, readRequest } from "./shared/settings.js";
export const name = PLUGIN_ID;
export const inject = ['llm', 'subprocess'];
/** Every field is volatile: editing a setting never reloads the plugin, so running models keep running. */
export const Config = z.object({
    enginePath: z.string().default('').description('llama-server to run instead of the plugin\'s own engine; empty uses the engine built by scripts/engine.mjs').volatile(),
    modelsDir: z.string().default('').description('Hugging Face cache for repository sources; empty uses the standard cache shared with llama.cpp').volatile(),
    logsDir: z.string().default('').description('Server log directory; empty uses the plugin data directory').volatile(),
    models: z.array(z.any()).default([]).description('Model entries (edited on the settings page)').volatile(),
    request: z.any().description('The settings page\'s latest start, stop or restart request').volatile(),
    status: z.dict(z.any()).default({}).description('Engine and model process status (written by the host)').volatile(),
    // schemastery infers plain field types; the loader hands volatile fields over as `Volatile` handles.
});
/**
 * The plugin's data directory (`$DSH_HOME/plugin-data/dsh-llama-cpp`).
 * @returns an absolute path.
 */
export function dataDirectory() {
    const home = process.env.DSH_HOME?.trim();
    return join(home !== undefined && home !== '' ? home : join(homedir(), '.dsh'), 'plugin-data', PLUGIN_ID);
}
/**
 * Wire the provider, the model processes and the settings row.
 * @param ctx - the plugin context.
 * @param config - the loaded config; volatile fields are read live.
 */
export function apply(ctx, config) {
    const host = ctx;
    const warn = (message) => { ctx.logger.warn(message); };
    const read = (key) => config?.[key]?.get();
    const models = () => readModels(read('models'));
    const globals = () => readGlobals({ enginePath: read('enginePath'), modelsDir: read('modelsDir'), logsDir: read('logsDir') });
    const writer = new SettingsWriter(() => host.get('settings'), PLUGIN_ID, warn, run => outsideTransactions(host.get('hmr'))(run));
    const spawn = spec => ctx.subprocess.spawn({
        argv: spec.argv,
        cwd: spec.cwd,
        env: spec.env,
        stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
        graceMs: 5000,
    });
    const manager = new ModelManager({
        models,
        globals,
        spawn,
        dataDir: dataDirectory(),
        writeStatus: (status) => { void writer.write(() => ({ status })); },
        modelsChanged: () => { ctx.emit('llm/models-updated', PROVIDER); },
        warn,
    });
    const readImage = () => {
        const attachments = host.get('attachments');
        if (attachments === undefined)
            return undefined;
        return async (ref, signal) => {
            const image = await attachments.readImageRequest(ref, requestImageTarget(ref), signal);
            return { data: image.data, mediaType: image.mediaType };
        };
    };
    ctx.llm.registerAdapter([PROVIDER], new LlamaCppAdapter({
        running: id => manager.running(id),
        listRunning: () => manager.listRunning(),
        lastExit: id => manager.lastExit(id),
        readImage,
    }));
    // A request stored before this load was handled (or abandoned) by the previous load.
    manager.seen(readRequest(read('request')));
    let fingerprint = JSON.stringify([models(), globals()]);
    host.on('loader/volatile-update', () => {
        try {
            const next = JSON.stringify([models(), globals()]);
            // The host's own status writes also land here; only real settings changes matter.
            if (next !== fingerprint) {
                fingerprint = next;
                manager.settingsChanged();
            }
            manager.handle(readRequest(read('request'))).catch((error) => { warn(`request failed: ${String(error)}`); });
        }
        catch (error) {
            warn(`settings update failed: ${String(error)}`);
        }
    });
    ctx.effect(() => () => manager.dispose(), 'dsh-llama-cpp: stop model processes');
    manager.flushStatus();
    manager.autoStart();
}
