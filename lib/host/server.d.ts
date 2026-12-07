/**
 * One llama-server process: start it on a free loopback port, follow its log
 * until `/health` answers, read `/props`, and report how it ended. A crash only
 * ends this process; the caller learns the reason through `onExit`.
 * @module dsh-llama-cpp/host/server
 */
import type { Readable } from 'node:stream';
import type { ExitInfo, ModelState, RuntimeInfo } from '../shared/status.ts';
/** The part of a `ctx.subprocess` handle this module uses. */
export interface ProcessHandle {
    readonly stdout: Readable | undefined;
    readonly stderr: Readable | undefined;
    readonly done: Promise<{
        exitCode: number | null;
        signal: string | null;
    }>;
    terminate(): void;
    waitForExit(signal?: AbortSignal): Promise<boolean>;
}
/** Starts a process; `ctx.subprocess.spawn` in the plugin, a plain child process in tests. */
export type Spawner = (spec: {
    argv: string[];
    cwd: string;
    env: Record<string, string>;
}) => ProcessHandle;
/** Everything one server needs to start. */
export interface ServerOptions {
    executable: string;
    /** Arguments after the executable for a given port. */
    args: (port: number) => string[];
    env: Record<string, string>;
    apiKey: string;
    cwd: string;
    spawn: Spawner;
    /** Loading time allowed once llama.cpp starts loading the model. */
    loadTimeoutMs: number;
    /** Called whenever state, progress or activity changes. */
    onChange: () => void;
    /** Called once when a process that had started ends without `stop()`. */
    onExit: (exit: ExitInfo) => void;
    fetch?: typeof fetch;
    /** Health poll interval; tests shorten it. */
    pollMs?: number;
}
/** A start that did not reach `running`. */
export declare class StartFailure extends Error {
    readonly exit: ExitInfo;
    constructor(exit: ExitInfo);
}
/**
 * Ask the operating system for a free loopback port.
 * @returns a port that was free a moment ago.
 */
export declare function freePort(): Promise<number>;
/**
 * Read `/props` into the facts the adapter and the page need.
 * @param props - the parsed `/props` body.
 * @returns runtime facts with safe defaults.
 */
export declare function readProps(props: unknown): RuntimeInfo;
/** One llama-server process and its lifecycle. */
export declare class LlamaServer {
    private readonly options;
    state: ModelState;
    activity: string;
    port: number;
    runtime: RuntimeInfo | undefined;
    readonly log: string[];
    private handle;
    private stopping;
    private loadingSince;
    private exitInfo;
    private readonly fetchImpl;
    constructor(options: ServerOptions);
    /** `http://127.0.0.1:<port>` of the running process. */
    get baseUrl(): string;
    /** The exit facts once the process has ended. */
    get exit(): ExitInfo | undefined;
    /**
     * Start the process and wait until it serves requests. A port that turns out
     * to be taken is replaced, up to three attempts.
     * @returns the server's runtime facts.
     * @throws StartFailure when the process ends, times out, or is stopped first.
     */
    start(): Promise<RuntimeInfo>;
    private attempt;
    private exitDiagnosis;
    private failure;
    private onLine;
    private setState;
    private get;
    /** Whether `stop()` was called; a start that fails after this is a cancel, not an error. */
    get stopRequested(): boolean;
    /**
     * Stop the process: terminate, wait for it (and anything it started) to exit.
     * @returns once the process is gone.
     */
    stop(): Promise<void>;
}
