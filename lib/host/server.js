/**
 * One llama-server process: start it on a free loopback port, follow its log
 * until `/health` answers, read `/props`, and report how it ended. A crash only
 * ends this process; the caller learns the reason through `onExit`.
 * @module dsh-llama-cpp/host/server
 */
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { diagnoseExit } from "./crash.js";
/** A start that did not reach `running`. */
export class StartFailure extends Error {
    exit;
    constructor(exit) {
        super(exit.detail === '' ? exit.reason : `${exit.reason}: ${exit.detail}`);
        this.exit = exit;
        this.name = 'StartFailure';
    }
}
/** How many log lines are kept for the crash report and the settings page. */
const LOG_LINES = 300;
/** Lines that move the state forward while starting. */
const LOADING = /loading model|llama_model_loader|load_tensors|llama_model_load/iu;
const DOWNLOADING = /download|downloading|fetching|being downloaded/iu;
/**
 * Ask the operating system for a free loopback port.
 * @returns a port that was free a moment ago.
 */
export function freePort() {
    return new Promise((resolve, reject) => {
        const probe = createServer();
        probe.unref();
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', () => {
            const address = probe.address();
            probe.close(() => {
                if (typeof address === 'object' && address !== null)
                    resolve(address.port);
                else
                    reject(new Error('no port assigned'));
            });
        });
    });
}
/**
 * Read `/props` into the facts the adapter and the page need.
 * @param props - the parsed `/props` body.
 * @returns runtime facts with safe defaults.
 */
export function readProps(props) {
    const record = (value) => typeof value === 'object' && value !== null ? value : {};
    const root = record(props);
    const settings = record(root.default_generation_settings);
    const caps = record(root.chat_template_caps);
    const levels = Array.isArray(caps.reasoning_effort_levels) ? caps.reasoning_effort_levels.filter((level) => typeof level === 'string') : [];
    const nCtx = typeof settings.n_ctx === 'number' ? settings.n_ctx : 0;
    return {
        ctxPerSlot: nCtx,
        slots: typeof root.total_slots === 'number' ? root.total_slots : 1,
        vision: record(root.modalities).vision === true,
        reasoningLevels: levels.filter(level => level !== 'none' && level !== 'off' && level !== 'default'),
        thinking: caps.supports_thinking === true || levels.length > 0,
        modelPath: typeof root.model_path === 'string' ? root.model_path : '',
        build: typeof root.build_info === 'string' ? root.build_info : '',
    };
}
/** One llama-server process and its lifecycle. */
export class LlamaServer {
    options;
    state = 'starting';
    activity = '';
    port = 0;
    runtime;
    log = [];
    handle;
    stopping = false;
    loadingSince;
    exitInfo;
    fetchImpl;
    constructor(options) {
        this.options = options;
        this.fetchImpl = options.fetch ?? fetch;
    }
    /** `http://127.0.0.1:<port>` of the running process. */
    get baseUrl() {
        return `http://127.0.0.1:${this.port}`;
    }
    /** The exit facts once the process has ended. */
    get exit() {
        return this.exitInfo;
    }
    /**
     * Start the process and wait until it serves requests. A port that turns out
     * to be taken is replaced, up to three attempts.
     * @returns the server's runtime facts.
     * @throws StartFailure when the process ends, times out, or is stopped first.
     */
    async start() {
        for (let attempt = 1;; attempt++) {
            try {
                return await this.attempt();
            }
            catch (error) {
                if (!(error instanceof StartFailure) || error.exit.reason !== 'port-in-use' || attempt >= 3 || this.stopping)
                    throw error;
                this.log.length = 0;
                this.exitInfo = undefined;
                this.setState('starting', '');
            }
        }
    }
    async attempt() {
        this.port = await freePort();
        const handle = this.options.spawn({
            argv: [this.options.executable, ...this.options.args(this.port)],
            cwd: this.options.cwd,
            env: this.options.env,
        });
        this.handle = handle;
        let ready = false;
        for (const stream of [handle.stdout, handle.stderr]) {
            if (stream === undefined)
                continue;
            createInterface({ input: stream, crlfDelay: Infinity }).on('line', line => { this.onLine(line); });
        }
        const ended = handle.done.then(outcome => outcome, (error) => {
            this.onLine(`failed to start the engine: ${String(error)}`);
            return { exitCode: null, signal: null };
        }).then((outcome) => {
            const diagnosis = this.exitDiagnosis(outcome);
            this.exitInfo = {
                code: outcome.exitCode,
                signal: outcome.signal,
                reason: diagnosis.reason,
                detail: diagnosis.detail,
                logTail: this.log.slice(-40),
                at: new Date().toISOString(),
            };
            if (this.stopping) {
                this.setState('stopped', '');
            }
            else if (ready) {
                this.setState('exited', '');
                this.options.onExit(this.exitInfo);
            }
            return this.exitInfo;
        });
        const pollMs = this.options.pollMs ?? 500;
        while (true) {
            const exited = await Promise.race([ended, delay(pollMs).then(() => undefined)]);
            if (exited !== undefined)
                throw new StartFailure(exited);
            if (this.stopping)
                throw new StartFailure(this.failure('killed', 'stopped before it was ready'));
            if (this.loadingSince !== undefined && Date.now() - this.loadingSince > this.options.loadTimeoutMs) {
                handle.terminate();
                const exit = await ended;
                throw new StartFailure({ ...exit, reason: 'startup-timeout', detail: `model did not finish loading within ${Math.round(this.options.loadTimeoutMs / 1000)} s` });
            }
            const health = await this.get('/health', false);
            if (health === 'unreachable')
                continue;
            if (health.status === 503) {
                if (this.loadingSince === undefined)
                    this.loadingSince = Date.now();
                if (this.state !== 'downloading')
                    this.setState('loading', this.activity);
                continue;
            }
            if (health.status !== 200)
                continue;
            const props = await this.get('/props', true);
            this.runtime = readProps(props === 'unreachable' ? undefined : props.body);
            ready = true;
            this.setState('running', '');
            return this.runtime;
        }
    }
    exitDiagnosis(outcome) {
        return diagnoseExit({ code: outcome.exitCode, signal: outcome.signal }, this.log);
    }
    failure(reason, detail) {
        return { code: null, signal: null, reason, detail, logTail: this.log.slice(-40), at: new Date().toISOString() };
    }
    onLine(raw) {
        // Progress output may redraw one line with carriage returns.
        const line = raw.split('\r').pop()?.trimEnd() ?? '';
        if (line === '')
            return;
        this.log.push(line);
        if (this.log.length > LOG_LINES)
            this.log.splice(0, this.log.length - LOG_LINES);
        if (this.state === 'running' || this.state === 'stopping' || this.state === 'stopped')
            return;
        if (LOADING.test(line)) {
            if (this.loadingSince === undefined)
                this.loadingSince = Date.now();
            this.setState('loading', line.trim().slice(0, 200));
        }
        else if (DOWNLOADING.test(line) && this.loadingSince === undefined) {
            this.setState('downloading', line.trim().slice(0, 200));
        }
    }
    setState(state, activity) {
        if (this.state === state && this.activity === activity)
            return;
        this.state = state;
        this.activity = activity;
        this.options.onChange();
    }
    async get(path, auth) {
        try {
            const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
                headers: auth ? { authorization: `Bearer ${this.options.apiKey}` } : {},
                signal: AbortSignal.timeout(5000),
            });
            let body;
            try {
                body = await response.json();
            }
            catch (_notJson) {
                body = undefined;
            }
            return { status: response.status, body };
        }
        catch (_notListeningYet) {
            // Connection refused until the HTTP server binds its port.
            return 'unreachable';
        }
    }
    /** Whether `stop()` was called; a start that fails after this is a cancel, not an error. */
    get stopRequested() {
        return this.stopping;
    }
    /**
     * Stop the process: terminate, wait for it (and anything it started) to exit.
     * @returns once the process is gone.
     */
    async stop() {
        this.stopping = true;
        const handle = this.handle;
        if (handle === undefined) {
            this.setState('stopped', '');
            return;
        }
        this.setState('stopping', '');
        handle.terminate();
        await handle.done.catch(() => undefined);
        await handle.waitForExit().catch(() => false);
        this.setState('stopped', '');
    }
}
function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}
