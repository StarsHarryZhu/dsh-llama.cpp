/**
 * All model processes of the plugin: acts on the settings page's start, stop
 * and restart requests, starts `autoStart` models, keeps the `status` setting
 * current, and tells the model catalog when the set of running models changes.
 * @module dsh-llama-cpp/host/manager
 */
import { type Spawner } from './server.ts';
import { type GlobalSettings, type ModelRequest, type ModelSettings } from '../shared/settings.ts';
import type { EngineStatus, ExitInfo, PluginStatus, RuntimeInfo } from '../shared/status.ts';
/** A model that is serving requests. */
export interface RunningModel {
    readonly model: ModelSettings;
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly runtime: RuntimeInfo;
    /** Changes on every start, so a prepared call can tell its process was replaced. */
    readonly generation: number;
    /** The process's exit facts, once it has ended. */
    exit(): ExitInfo | undefined;
}
/** What the manager needs from the plugin. */
export interface ManagerOptions {
    models: () => ModelSettings[];
    globals: () => GlobalSettings;
    spawn: Spawner;
    /** Default log directory when the setting is empty. */
    dataDir: string;
    /** Stores the `status` setting. */
    writeStatus: (status: PluginStatus) => void;
    /** Tells the model catalog the running set or its facts changed. */
    modelsChanged: () => void;
    warn: (message: string) => void;
    /** Root for the plugin's own engine; tests point it elsewhere. */
    pluginRoot?: string;
    /** Minimum time between status writes. */
    statusIntervalMs?: number;
    /** Health poll interval of new servers. */
    pollMs?: number;
}
/** Owns every model process. */
export declare class ModelManager {
    private readonly options;
    private readonly instances;
    private readonly lastExits;
    private readonly errors;
    private lastNonce;
    private generation;
    private disposed;
    private writeTimer;
    private lastWrite;
    constructor(options: ManagerOptions);
    /** Where server logs go. */
    logsDir(): string;
    /** The engine the settings select. */
    engine(): EngineStatus;
    /**
     * Mark a stored request as handled without acting on it: the request left
     * from before a restart must not start or stop anything.
     * @param request - the stored request, if any.
     */
    seen(request: ModelRequest | undefined): void;
    /**
     * Act on a page request once; a repeated nonce is ignored.
     * @param request - the stored request.
     * @returns when the action has finished (callers need not wait).
     */
    handle(request: ModelRequest | undefined): Promise<void>;
    /** Start every model marked `autoStart`. */
    autoStart(): void;
    /**
     * The running model with this id.
     * @param id - model id.
     * @returns the model, or undefined unless it is serving requests.
     */
    running(id: string): RunningModel | undefined;
    /** @returns every model serving requests, in settings order. */
    listRunning(): RunningModel[];
    /**
     * Why a model cannot serve a request right now.
     * @param id - model id.
     * @returns the most recent exit, if the model ended.
     */
    lastExit(id: string): ExitInfo | undefined;
    /**
     * Start one model; a model that is already starting or running is left alone.
     * @param id - model id.
     * @returns when it runs or failed to start.
     */
    start(id: string): Promise<void>;
    /**
     * Stop one model and wait for its process to exit.
     * @param id - model id.
     */
    stop(id: string): Promise<void>;
    /**
     * Re-read the settings: stop processes whose entry was deleted and mark
     * running ones whose arguments changed since they started.
     */
    settingsChanged(): void;
    /** Stop everything; the plugin is going away. */
    dispose(): Promise<void>;
    private fail;
    /** The `status` value for the current moment. */
    status(): PluginStatus;
    /** Write the status soon, at most once per interval, always with the latest picture. */
    private scheduleStatus;
    /** Write the status now (startup and tests). */
    flushStatus(): void;
}
