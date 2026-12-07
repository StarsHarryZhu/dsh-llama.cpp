/**
 * Explain why a llama-server process ended, from its exit facts and the last
 * lines of its log. The reason is a stable code; the settings page shows the
 * localized advice for it, and the `detail` line quotes llama.cpp itself.
 * @module dsh-llama-cpp/host/crash
 */

import type { CrashReason } from '../shared/status.ts'

/** A reason and the log line that shows it. */
export interface Diagnosis {
  reason: CrashReason
  detail: string
}

/** Log patterns, most specific first. */
const PATTERNS: ReadonlyArray<readonly [CrashReason, RegExp]> = [
  ['assert', /GGML_ASSERT|GGML_ABORT|assertion failed/iu],
  ['out-of-memory', /out of memory|failed to allocate|insufficient memory|OutOfMemory|cudaMalloc failed|not enough memory|failed to fit|unable to allocate/iu],
  ['port-in-use', /address already in use|couldn't bind|failed to bind|bind failed/iu],
  ['file-missing', /no such file or directory|failed to open .*\.gguf|does not exist|file not found/iu],
  ['download-failed', /failed to download|download failed|repository not found|could not resolve host|HTTP error|cannot download|not available in cache|not found in cache/iu],
  ['load-failed', /failed to load model|error loading model|unable to load model|llama_model_load: error|failed to load the model|unknown model architecture/iu],
  ['bad-argument', /invalid argument|unknown argument|error while handling argument|invalid value for/iu],
]

/**
 * Find the log line that explains a failure.
 *
 * llama.cpp usually prints the specific error (`error loading model: …`)
 * before a generic summary (`failed to load model`), so among the lines that
 * show a reason, one that says `error` wins over the latest one.
 * @param lines - the last log lines, oldest first.
 * @returns the first matching reason by priority, with the line that shows it best.
 */
export function diagnoseLog(lines: readonly string[]): Diagnosis | undefined {
  for (const [reason, pattern] of PATTERNS) {
    const matches = lines.filter(line => pattern.test(line))
    const line = matches.find(entry => /\berror\b/iu.test(entry)) ?? matches[matches.length - 1]
    if (line !== undefined) return { reason, detail: line.trim().slice(0, 500) }
  }
  return undefined
}

/**
 * Explain one process exit.
 * @param exit - exit code and signal of the process.
 * @param lines - the last log lines, oldest first.
 * @returns the reason and the line that names it (empty when only the signal tells).
 */
export function diagnoseExit(exit: { code: number | null; signal: string | null }, lines: readonly string[]): Diagnosis {
  const fromLog = diagnoseLog(lines)
  if (fromLog !== undefined) return fromLog
  const last = [...lines].reverse().find(line => /error|fail/iu.test(line))?.trim().slice(0, 500) ?? ''
  if (exit.signal === 'SIGSEGV' || exit.signal === 'SIGBUS') return { reason: 'segfault', detail: last }
  if (exit.signal === 'SIGABRT') return { reason: 'abort', detail: last }
  // macOS kills processes under memory pressure with SIGKILL and leaves no log line.
  if (exit.signal === 'SIGKILL') return { reason: 'killed', detail: last }
  return { reason: 'unknown', detail: last }
}
