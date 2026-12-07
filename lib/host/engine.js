/**
 * Locate the llama-server that runs the models: the plugin's own engine
 * (`engine/bin/<platform>-<arch>/`, built by `scripts/engine.mjs`) unless the
 * settings name another executable.
 * @module dsh-llama-cpp/host/engine
 */
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
/** The plugin's root: `lib/host` and `src/host` both sit two levels below it. */
export const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Executable file name on this platform. */
const EXE = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
/**
 * Where the plugin's own engine lives for this platform.
 * @param root - the plugin root.
 * @returns the engine directory.
 */
export function bundledEngineDir(root = PLUGIN_ROOT) {
    return join(root, 'engine', 'bin', `${process.platform}-${process.arch}`);
}
/**
 * Expand a leading `~` to the home directory.
 * @param path - a path from the settings.
 * @returns the expanded path.
 */
export function expandHome(path) {
    return path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path;
}
function readInfo(dir) {
    try {
        const value = JSON.parse(readFileSync(join(dir, 'engine.json'), 'utf8'));
        return typeof value === 'object' && value !== null ? value : undefined;
    }
    catch (_noEngineInfo) {
        // The info file is optional: an engine copied in by hand still runs.
        return undefined;
    }
}
function executable(path) {
    try {
        if (!statSync(path).isFile())
            return 'not a file';
        accessSync(path, constants.X_OK);
        return undefined;
    }
    catch (error) {
        return error.code === 'ENOENT' ? 'missing' : 'not executable';
    }
}
/**
 * Describe the engine the settings select.
 * @param enginePath - the `enginePath` setting; empty selects the plugin's own engine.
 * @param root - the plugin root.
 * @returns where it is, whether it can run, and what `engine.json` says about it.
 */
export function locateEngine(enginePath, root = PLUGIN_ROOT) {
    if (enginePath !== '') {
        const path = resolve(expandHome(enginePath));
        const problem = executable(path);
        return problem === undefined
            ? { found: true, path, bundled: false }
            : { found: false, path, bundled: false, problem };
    }
    const dir = bundledEngineDir(root);
    const path = join(dir, EXE);
    const problem = executable(path);
    if (problem !== undefined)
        return { found: false, path, bundled: true, problem: problem === 'missing' ? 'not-built' : problem };
    const info = readInfo(dir);
    return {
        found: true,
        path,
        bundled: true,
        ...info?.version === undefined ? {} : { version: info.version.replace(/^version:\s*/u, '') },
        ...info?.tag === undefined ? {} : { tag: info.tag },
        ...info?.https === undefined ? {} : { https: info.https },
    };
}
