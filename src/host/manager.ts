/**
 * All model processes of the plugin: acts on the settings page's start, stop
 * and restart requests, starts `autoStart` models, keeps the `status` setting
 * current, and tells the model catalog when the set of running models changes.
 * @module dsh-llama-cpp/host/manager
 */

import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { argsHash, buildLaunch } from './args.ts'
import { expandHome, locateEngine } from './engine.ts'
import { LlamaServer, StartFailure, type Spawner } from './server.ts'
import { modelProblem, type GlobalSettings, type ModelRequest, type ModelSettings } from '../shared/settings.ts'
import type { EngineStatus, ExitInfo, ModelStatus, PluginStatus, RuntimeInfo } from '../shared/status.ts'

/** A model that is serving requests. */
export interface RunningModel {
  readonly model: ModelSettings
  readonly baseUrl: string
  readonly apiKey: string
  readonly runtime: RuntimeInfo
  /** Changes on every start, so a prepared call can tell its process was replaced. */
  readonly generation: number
  /** The process's exit facts, once it has ended. */
  exit(): ExitInfo | undefined
}

/** What the manager needs from the plugin. */
export interface ManagerOptions {
  models: () => ModelSettings[]
  globals: () => GlobalSettings
  spawn: Spawner
  /** Default log directory when the setting is empty. */
  dataDir: string
  /** Stores the `status` setting. */
  writeStatus: (status: PluginStatus) => void
  /** Tells the model catalog the running set or its facts changed. */
  modelsChanged: () => void
  warn: (message: string) => void
  /** Root for the plugin's own engine; tests point it elsewhere. */
  pluginRoot?: string
  /** Minimum time between status writes. */
  statusIntervalMs?: number
  /** Health poll interval of new servers. */
  pollMs?: number
}

interface Instance {
  server: LlamaServer
  model: ModelSettings
  apiKey: string
  hash: string
  generation: number
  startedAt: string
  starting: Promise<void>
}

/** Owns every model process. */
export class ModelManager {
  private readonly instances = new Map<string, Instance>()
  private readonly lastExits = new Map<string, ExitInfo>()
  private readonly errors = new Map<string, ExitInfo>()
  private lastNonce: string | undefined
  private generation = 0
  private disposed = false
  private writeTimer: ReturnType<typeof setTimeout> | undefined
  private lastWrite = 0

  constructor(private readonly options: ManagerOptions) {}

  /** Where server logs go. */
  logsDir(): string {
    const configured = this.options.globals().logsDir
    return configured === '' ? join(this.options.dataDir, 'logs') : expandHome(configured)
  }

  /** The engine the settings select. */
  engine(): EngineStatus {
    return locateEngine(this.options.globals().enginePath, this.options.pluginRoot)
  }

  /**
   * Mark a stored request as handled without acting on it: the request left
   * from before a restart must not start or stop anything.
   * @param request - the stored request, if any.
   */
  seen(request: ModelRequest | undefined): void {
    if (request !== undefined) this.lastNonce = request.nonce
  }

  /**
   * Act on a page request once; a repeated nonce is ignored.
   * @param request - the stored request.
   * @returns when the action has finished (callers need not wait).
   */
  async handle(request: ModelRequest | undefined): Promise<void> {
    if (request === undefined || request.nonce === this.lastNonce) return
    this.lastNonce = request.nonce
    switch (request.action) {
      case 'start': return this.start(request.modelId)
      case 'stop': return this.stop(request.modelId)
      case 'restart':
        await this.stop(request.modelId)
        return this.start(request.modelId)
    }
  }

  /** Start every model marked `autoStart`. */
  autoStart(): void {
    for (const model of this.options.models()) {
      if (model.autoStart) void this.start(model.id)
    }
  }

  /**
   * The running model with this id.
   * @param id - model id.
   * @returns the model, or undefined unless it is serving requests.
   */
  running(id: string): RunningModel | undefined {
    const instance = this.instances.get(id)
    if (instance === undefined || instance.server.state !== 'running' || instance.server.runtime === undefined) return undefined
    const { server } = instance
    return {
      model: this.options.models().find(model => model.id === id) ?? instance.model,
      baseUrl: server.baseUrl,
      apiKey: instance.apiKey,
      runtime: server.runtime as RuntimeInfo,
      generation: instance.generation,
      exit: () => server.exit,
    }
  }

  /** @returns every model serving requests, in settings order. */
  listRunning(): RunningModel[] {
    const order = this.options.models().map(model => model.id)
    return [...this.instances.keys()]
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))
      .map(id => this.running(id))
      .filter((model): model is RunningModel => model !== undefined)
  }

  /**
   * Why a model cannot serve a request right now.
   * @param id - model id.
   * @returns the most recent exit, if the model ended.
   */
  lastExit(id: string): ExitInfo | undefined {
    return this.lastExits.get(id) ?? this.errors.get(id)
  }

  /**
   * Start one model; a model that is already starting or running is left alone.
   * @param id - model id.
   * @returns when it runs or failed to start.
   */
  async start(id: string): Promise<void> {
    if (this.disposed) return
    const existing = this.instances.get(id)
    if (existing !== undefined) return existing.starting
    const model = this.options.models().find(entry => entry.id === id)
    if (model === undefined) return
    const globals = this.options.globals()
    this.errors.delete(id)
    const problem = modelProblem(model)
    if (problem !== undefined) {
      this.fail(id, { reason: 'bad-argument', detail: problem })
      return
    }
    const engine = this.engine()
    if (!engine.found) {
      this.fail(id, { reason: 'engine-missing', detail: `${engine.path} (${engine.problem ?? 'missing'})` })
      return
    }
    const logsDir = this.logsDir()
    try {
      mkdirSync(logsDir, { recursive: true })
    } catch (error) {
      this.fail(id, { reason: 'bad-argument', detail: `cannot create log directory ${logsDir}: ${String(error)}` })
      return
    }
    const apiKey = randomBytes(24).toString('hex')
    const logFile = join(logsDir, `${id}.log`)
    let env: Record<string, string>
    try {
      env = buildLaunch(model, globals, { port: 0, apiKey, logFile }).env
    } catch (error) {
      this.fail(id, { reason: 'bad-argument', detail: String(error instanceof Error ? error.message : error) })
      return
    }
    const server = new LlamaServer({
      executable: engine.path,
      args: port => buildLaunch(model, globals, { port, apiKey, logFile }).args,
      env,
      apiKey,
      cwd: logsDir,
      spawn: this.options.spawn,
      loadTimeoutMs: model.startupTimeoutSec * 1000,
      onChange: () => { this.scheduleStatus() },
      onExit: (exit) => {
        this.lastExits.set(id, exit)
        if (this.instances.get(id)?.server === server) this.instances.delete(id)
        this.options.warn(`model ${id} exited: ${exit.reason}${exit.detail === '' ? '' : ` (${exit.detail})`}`)
        this.options.modelsChanged()
        this.scheduleStatus()
      },
      ...this.options.pollMs === undefined ? {} : { pollMs: this.options.pollMs },
    })
    const instance: Instance = {
      server,
      model,
      apiKey,
      hash: argsHash(model, globals),
      generation: ++this.generation,
      startedAt: new Date().toISOString(),
      starting: Promise.resolve(),
    }
    this.instances.set(id, instance)
    this.scheduleStatus()
    instance.starting = server.start().then(
      () => {
        this.lastExits.delete(id)
        this.options.modelsChanged()
        this.scheduleStatus()
      },
      (error: unknown) => {
        if (this.instances.get(id)?.server === server) this.instances.delete(id)
        if (error instanceof StartFailure && !server.stopRequested) this.errors.set(id, error.exit)
        else if (!(error instanceof StartFailure)) this.fail(id, { reason: 'unknown', detail: String(error) })
        this.scheduleStatus()
      },
    )
    return instance.starting
  }

  /**
   * Stop one model and wait for its process to exit.
   * @param id - model id.
   */
  async stop(id: string): Promise<void> {
    const instance = this.instances.get(id)
    if (instance === undefined) return
    const wasRunning = instance.server.state === 'running'
    await instance.server.stop()
    if (this.instances.get(id) === instance) this.instances.delete(id)
    await instance.starting
    if (wasRunning) this.options.modelsChanged()
    this.scheduleStatus()
  }

  /**
   * Re-read the settings: stop processes whose entry was deleted and mark
   * running ones whose arguments changed since they started.
   */
  settingsChanged(): void {
    const ids = new Set(this.options.models().map(model => model.id))
    for (const id of [...this.instances.keys()]) {
      if (!ids.has(id)) void this.stop(id)
    }
    for (const id of [...this.lastExits.keys()]) if (!ids.has(id)) this.lastExits.delete(id)
    for (const id of [...this.errors.keys()]) if (!ids.has(id)) this.errors.delete(id)
    // Names, output budgets and thinking control are read per request, so the catalog may change.
    this.options.modelsChanged()
    this.scheduleStatus()
  }

  /** Stop everything; the plugin is going away. */
  async dispose(): Promise<void> {
    this.disposed = true
    if (this.writeTimer !== undefined) clearTimeout(this.writeTimer)
    await Promise.all([...this.instances.keys()].map(id => this.stop(id).catch((error: unknown) => {
      this.options.warn(`stopping ${id} failed: ${String(error)}`)
    })))
  }

  private fail(id: string, failure: Pick<ExitInfo, 'reason' | 'detail'>): void {
    this.errors.set(id, { code: null, signal: null, logTail: [], at: new Date().toISOString(), ...failure })
    this.scheduleStatus()
  }

  /** The `status` value for the current moment. */
  status(): PluginStatus {
    const globals = this.options.globals()
    const models: Record<string, ModelStatus> = {}
    for (const model of this.options.models()) {
      const instance = this.instances.get(model.id)
      const error = this.errors.get(model.id)
      const lastExit = error ?? this.lastExits.get(model.id)
      if (instance !== undefined) {
        const { server } = instance
        models[model.id] = {
          state: server.state,
          ...server.port === 0 ? {} : { port: server.port },
          ...server.activity === '' ? {} : { activity: server.activity },
          startedAt: instance.startedAt,
          ...server.runtime === undefined ? {} : { runtime: server.runtime },
          argsHash: instance.hash,
          stale: argsHash(model, globals) !== instance.hash,
          ...lastExit === undefined ? {} : { lastExit },
        }
      } else {
        models[model.id] = {
          state: error !== undefined ? 'error' : this.lastExits.has(model.id) ? 'exited' : 'stopped',
          ...lastExit === undefined ? {} : { lastExit },
        }
      }
    }
    return { engine: this.engine(), models, logsDir: this.logsDir(), updatedAt: new Date().toISOString() }
  }

  /** Write the status soon, at most once per interval, always with the latest picture. */
  private scheduleStatus(): void {
    if (this.disposed || this.writeTimer !== undefined) return
    const interval = this.options.statusIntervalMs ?? 1000
    const wait = Math.max(0, this.lastWrite + interval - Date.now())
    this.writeTimer = setTimeout(() => {
      this.writeTimer = undefined
      this.lastWrite = Date.now()
      try {
        this.options.writeStatus(this.status())
      } catch (error) {
        this.options.warn(`status update failed: ${String(error)}`)
      }
    }, wait)
  }

  /** Write the status now (startup and tests). */
  flushStatus(): void {
    if (this.writeTimer !== undefined) clearTimeout(this.writeTimer)
    this.writeTimer = undefined
    this.lastWrite = Date.now()
    this.options.writeStatus(this.status())
  }
}
