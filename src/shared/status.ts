/**
 * The `status` setting: written only by the host, read by the settings page.
 * Every write replaces the whole value, so the page always sees one consistent
 * picture of the engine and every model process.
 * @module dsh-llama-cpp/shared/status
 */

/** Lifecycle of one model process. */
export type ModelState = 'stopped' | 'starting' | 'downloading' | 'loading' | 'running' | 'stopping' | 'exited' | 'error'

/** Why the process ended, as far as its exit and log tell. */
export interface ExitInfo {
  /** Exit code, when the process exited by itself. */
  code: number | null
  /** Signal name, when the process was killed (`SIGSEGV`, `SIGABRT`, …). */
  signal: string | null
  /** Stable reason code; the page shows its localized advice. */
  reason: CrashReason
  /** The log line that names the cause, when one was found. */
  detail: string
  /** The last log lines before the exit. */
  logTail: string[]
  /** ISO time of the exit. */
  at: string
}

/** Causes the crash reader recognizes. */
export type CrashReason =
  | 'out-of-memory'
  | 'assert'
  | 'load-failed'
  | 'file-missing'
  | 'download-failed'
  | 'port-in-use'
  | 'bad-argument'
  | 'startup-timeout'
  | 'engine-missing'
  | 'segfault'
  | 'abort'
  | 'killed'
  | 'unknown'

/** What a running server reports about itself (`GET /props`). */
export interface RuntimeInfo {
  /** Context tokens per slot: the window one request can use. */
  ctxPerSlot: number
  slots: number
  vision: boolean
  /** Reasoning levels the chat template accepts, in its order. */
  reasoningLevels: string[]
  /** Whether the chat template supports thinking at all. */
  thinking: boolean
  /** The model file llama.cpp loaded. */
  modelPath: string
  build: string
}

/** Status of one model entry. */
export interface ModelStatus {
  state: ModelState
  pid?: number
  port?: number
  /** Download or load progress, 0–1, while starting. */
  progress?: number
  /** A short line describing what the process is doing right now. */
  activity?: string
  startedAt?: string
  runtime?: RuntimeInfo
  /** Fingerprint of the arguments the running process was started with. */
  argsHash?: string
  /** The settings changed since this process started; a restart applies them. */
  stale?: boolean
  /** The most recent exit or start failure; kept after a later successful start until the next one. */
  lastExit?: ExitInfo
}

/** Status of the engine the plugin runs. */
export interface EngineStatus {
  found: boolean
  /** Executable that will run. */
  path: string
  /** Whether it is the plugin's own engine (not an override). */
  bundled: boolean
  version?: string
  tag?: string
  /** Whether the engine can download from Hugging Face. */
  https?: boolean
  /** Why it was not found or could not run. */
  problem?: string
}

/** The whole `status` value. */
export interface PluginStatus {
  engine?: EngineStatus
  models: Record<string, ModelStatus>
  /** Where server logs are written. */
  logsDir?: string
  updatedAt?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Read the stored status leniently: the page must keep rendering whatever an older or newer host wrote.
 * @param value - the stored `status` setting.
 * @returns a status with a models map.
 */
export function readStatus(value: unknown): PluginStatus {
  if (!isRecord(value)) return { models: {} }
  const models: Record<string, ModelStatus> = {}
  if (isRecord(value.models)) {
    for (const [id, entry] of Object.entries(value.models)) {
      if (isRecord(entry) && typeof entry.state === 'string') models[id] = entry as unknown as ModelStatus
    }
  }
  return {
    ...isRecord(value.engine) ? { engine: value.engine as unknown as EngineStatus } : {},
    ...typeof value.logsDir === 'string' ? { logsDir: value.logsDir } : {},
    ...typeof value.updatedAt === 'string' ? { updatedAt: value.updatedAt } : {},
    models,
  }
}
