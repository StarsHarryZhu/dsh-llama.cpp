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

import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-subprocess'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { LlamaCppAdapter } from './host/adapter.ts'
import { ModelManager } from './host/manager.ts'
import type { Spawner } from './host/server.ts'
import { outsideTransactions, SettingsWriter, type SettingsLike } from './host/status-writer.ts'
import { requestImageTarget, type ImageReader, type ImageRequestTarget } from './host/wire.ts'
import { PLUGIN_ID, PROVIDER, readGlobals, readModels, readRequest } from './shared/settings.ts'

export const name = PLUGIN_ID
export const inject = ['llm', 'subprocess']

/** The settings row; every field is live (`.get()` reads the current value). */
export interface Config {
  enginePath: Volatile<string>
  modelsDir: Volatile<string>
  logsDir: Volatile<string>
  models: Volatile<unknown[]>
  request?: Volatile<unknown>
  status: Volatile<Record<string, unknown>>
}

/** Every field is volatile: editing a setting never reloads the plugin, so running models keep running. */
export const Config: z<Config> = z.object({
  enginePath: z.string().default('').description('llama-server to run instead of the plugin\'s own engine; empty uses the engine built by scripts/engine.mjs').volatile(),
  modelsDir: z.string().default('').description('Hugging Face cache for repository sources; empty uses the standard cache shared with llama.cpp').volatile(),
  logsDir: z.string().default('').description('Server log directory; empty uses the plugin data directory').volatile(),
  models: z.array(z.any()).default([]).description('Model entries (edited on the settings page)').volatile(),
  request: z.any().description('The settings page\'s latest start, stop or restart request').volatile(),
  status: z.dict(z.any()).default({}).description('Engine and model process status (written by the host)').volatile(),
// schemastery infers plain field types; the loader hands volatile fields over as `Volatile` handles.
}) as unknown as z<Config>

/** Services read beyond the injected ones. */
/** The part of the attachment store this plugin uses, in DSH 0.3's shape. */
interface AttachmentsLike {
  readImageRequest(ref: ImageAttachmentRef, target: ImageRequestTarget, signal?: AbortSignal): Promise<{ data: Uint8Array; mediaType: string }>
}

interface HostContext {
  get(name: 'settings'): SettingsLike | undefined
  get(name: 'hmr'): unknown
  get(name: 'attachments'): AttachmentsLike | undefined
  on(name: 'loader/volatile-update', listener: () => void): () => void
}

/**
 * The plugin's data directory (`$DSH_HOME/plugin-data/dsh-llama-cpp`).
 * @returns an absolute path.
 */
export function dataDirectory(): string {
  const home = process.env.DSH_HOME?.trim()
  return join(home !== undefined && home !== '' ? home : join(homedir(), '.dsh'), 'plugin-data', PLUGIN_ID)
}

/**
 * Wire the provider, the model processes and the settings row.
 * @param ctx - the plugin context.
 * @param config - the loaded config; volatile fields are read live.
 */
export function apply(ctx: Context, config: Config): void {
  const host = ctx as unknown as HostContext
  const warn = (message: string): void => { ctx.logger.warn(message) }
  const read = (key: keyof Config): unknown => config?.[key]?.get()
  const models = () => readModels(read('models'))
  const globals = () => readGlobals({ enginePath: read('enginePath'), modelsDir: read('modelsDir'), logsDir: read('logsDir') })

  const writer = new SettingsWriter(() => host.get('settings'), PLUGIN_ID, warn, run => outsideTransactions(host.get('hmr'))(run))
  const spawn: Spawner = spec => ctx.subprocess.spawn({
    argv: spec.argv,
    cwd: spec.cwd,
    env: spec.env,
    stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
    graceMs: 5000,
  })
  const manager = new ModelManager({
    models,
    globals,
    spawn,
    dataDir: dataDirectory(),
    writeStatus: (status) => { void writer.write(() => ({ status })) },
    modelsChanged: () => { ctx.emit('llm/models-updated', PROVIDER) },
    warn,
  })

  const readImage = (): ImageReader | undefined => {
    const attachments = host.get('attachments')
    if (attachments === undefined) return undefined
    return async (ref: ImageAttachmentRef, signal?: AbortSignal) => {
      const image = await attachments.readImageRequest(ref, requestImageTarget(ref), signal)
      return { data: image.data, mediaType: image.mediaType }
    }
  }
  ctx.llm.registerAdapter([PROVIDER], new LlamaCppAdapter({
    running: id => manager.running(id),
    listRunning: () => manager.listRunning(),
    lastExit: id => manager.lastExit(id),
    readImage,
  }))

  // A request stored before this load was handled (or abandoned) by the previous load.
  manager.seen(readRequest(read('request')))
  let fingerprint = JSON.stringify([models(), globals()])
  host.on('loader/volatile-update', () => {
    try {
      const next = JSON.stringify([models(), globals()])
      // The host's own status writes also land here; only real settings changes matter.
      if (next !== fingerprint) {
        fingerprint = next
        manager.settingsChanged()
      }
      manager.handle(readRequest(read('request'))).catch((error: unknown) => { warn(`request failed: ${String(error)}`) })
    } catch (error) {
      warn(`settings update failed: ${String(error)}`)
    }
  })
  ctx.effect(() => () => manager.dispose(), 'dsh-llama-cpp: stop model processes')

  manager.flushStatus()
  manager.autoStart()
}
