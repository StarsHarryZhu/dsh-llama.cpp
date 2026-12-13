/**
 * Test helpers: an executable wrapper around the fake llama-server, a spawner
 * over plain child processes, and a manager wired to both.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ModelManager } from '../src/host/manager.ts'
import type { Spawner } from '../src/host/server.ts'
import { MODEL_DEFAULTS, type GlobalSettings, type ModelSettings } from '../src/shared/settings.ts'
import type { PluginStatus } from '../src/shared/status.ts'

export const FAKE_SERVER = join(import.meta.dirname, 'fixtures', 'fake-llama-server.mjs')

/**
 * A temporary directory holding an executable `llama-server` that runs the fake.
 * @returns the directory and the executable.
 */
export function fakeEngine(): { dir: string; exe: string } {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-llama-cpp-test-'))
  const exe = join(dir, 'llama-server')
  writeFileSync(exe, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_SERVER}" "$@"\n`)
  chmodSync(exe, 0o755)
  return { dir, exe }
}

/** A spawner over `child_process`, recording the children it starts. */
export function nodeSpawner(extraEnv: Record<string, string> = {}): Spawner & { children: ChildProcess[] } {
  const children: ChildProcess[] = []
  const spawner = (({ argv, cwd, env }) => {
    const child = spawn(argv[0] as string, argv.slice(1), { cwd, env: { ...process.env, ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] })
    children.push(child)
    const done = new Promise<{ exitCode: number | null; signal: string | null }>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code, signal) => { resolve({ exitCode: code, signal }) })
    })
    return {
      stdout: child.stdout ?? undefined,
      stderr: child.stderr ?? undefined,
      done,
      terminate: () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM') },
      waitForExit: async () => { await done.catch(() => undefined); return true },
    }
  }) as Spawner & { children: ChildProcess[] }
  spawner.children = children
  return spawner
}

/**
 * A model entry with test defaults.
 * @param patch - fields to change.
 * @returns a complete entry.
 */
export function model(patch: Partial<ModelSettings> = {}): ModelSettings {
  return { ...MODEL_DEFAULTS, id: 'fake', name: 'Fake model', path: '/models/fake.gguf', ctxSize: 8192, ...patch }
}

/** A manager over the fake engine, with its recorded status writes and catalog notifications. */
export function testManager(options: { models: ModelSettings[]; env?: Record<string, string> }) {
  const engine = fakeEngine()
  let models = options.models
  const globals: GlobalSettings = { enginePath: engine.exe, modelsDir: '', logsDir: join(engine.dir, 'logs') }
  const statuses: PluginStatus[] = []
  const warnings: string[] = []
  let catalogChanges = 0
  const spawner = nodeSpawner(options.env)
  const manager = new ModelManager({
    models: () => models,
    globals: () => globals,
    spawn: spawner,
    dataDir: engine.dir,
    writeStatus: (status) => { statuses.push(status) },
    modelsChanged: () => { catalogChanges++ },
    warn: (message) => { warnings.push(message) },
    statusIntervalMs: 0,
    pollMs: 30,
  })
  return {
    manager,
    spawner,
    engine,
    statuses,
    warnings,
    catalogChanges: () => catalogChanges,
    setModels: (next: ModelSettings[]) => { models = next },
    latest: (): PluginStatus => manager.status(),
  }
}

/**
 * Wait until a condition holds.
 * @param check - the condition.
 * @param timeoutMs - how long to wait.
 */
export async function until(check: () => boolean, timeoutMs = 15_000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}
