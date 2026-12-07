/**
 * Write host-owned fields (`status`) into this plugin's settings row, one
 * write at a time, outside any open settings transaction. Adapted from
 * dsh-assistant's `SettingsWriter`.
 * @module dsh-llama-cpp/host/status-writer
 */

/** The part of the `settings` service this module uses. */
export interface SettingsLike {
  describe(options?: { redactSecrets?: boolean }): readonly { ns: string }[]
  mutate(ns: string, ops: readonly { op: 'set'; path: readonly string[]; value: unknown }[]): Promise<unknown>
}

/**
 * Run a call outside the host's settings transaction.
 *
 * Settings updates run in the HMR service's exclusive transactions, which
 * refuse to nest; the "inside a transaction" flag is an AsyncLocalStorage, so
 * every async continuation started by a settings change (a start the page
 * requested) still carries it. Leaving that storage lets the write queue
 * behind the open transaction instead of failing.
 * @param hmr - the `hmr` service, if present.
 * @returns a runner; a plain call when the service or its storage is absent.
 */
export function outsideTransactions(hmr: unknown): <T>(run: () => T) => T {
  const storage = (hmr as { executing?: { exit?: unknown } } | undefined)?.executing
  const exit = storage?.exit
  if (typeof exit !== 'function') return run => run()
  return run => (exit as (callback: () => unknown) => unknown).call(storage, run) as ReturnType<typeof run>
}

/** Retries of a write refused because a settings transaction is still open. */
const MAX_NESTED_RETRIES = 50

/** Delay between those retries, in milliseconds. */
const NESTED_RETRY_MS = 100

/** Serial writer for host-owned fields of one settings row. */
export class SettingsWriter {
  private queue: Promise<void> = Promise.resolve()

  /**
   * @param settings - the settings service, read at write time.
   * @param namespace - this plugin's settings namespace.
   * @param warn - reports a write that failed for good.
   * @param outside - runs a call outside any open settings transaction.
   */
  constructor(
    private readonly settings: () => SettingsLike | undefined,
    private readonly namespace: string,
    private readonly warn: (message: string) => void,
    private readonly outside: <T>(run: () => T) => T = run => run(),
  ) {}

  private ns(settings: SettingsLike): string {
    const forms = settings.describe()
    return forms.find(form => form.ns === this.namespace)?.ns
      ?? forms.find(form => form.ns.endsWith(this.namespace))?.ns
      ?? this.namespace
  }

  /**
   * Queue one write. Each field replaces what is stored (`set`, never a merge).
   * @param patch - computes the fields to set at write time, or undefined to skip.
   * @returns a promise that settles when this write is done.
   */
  write(patch: () => Record<string, unknown> | undefined): Promise<void> {
    const run = async (): Promise<void> => {
      for (let attempt = 0; ; attempt += 1) {
        const settings = this.settings()
        if (settings === undefined) return
        const fields = patch()
        if (fields === undefined) return
        try {
          const ns = this.ns(settings)
          const ops = Object.entries(fields).map(([key, value]) => ({ op: 'set' as const, path: [key], value }))
          await this.outside(() => settings.mutate(ns, ops))
          return
        } catch (error) {
          if (/cannot be nested/u.test(String(error)) && attempt < MAX_NESTED_RETRIES) {
            await new Promise(resolve => setTimeout(resolve, NESTED_RETRY_MS))
            continue
          }
          this.warn(`could not store ${Object.keys(fields).join(', ')}: ${String(error)}`)
          return
        }
      }
    }
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => undefined)
    return next
  }
}
