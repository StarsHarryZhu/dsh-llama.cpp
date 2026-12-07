/**
 * Explain why a llama-server process ended, from its exit facts and the last
 * lines of its log. The reason is a stable code; the settings page shows the
 * localized advice for it, and the `detail` line quotes llama.cpp itself.
 * @module dsh-llama-cpp/host/crash
 */
import type { CrashReason } from '../shared/status.ts';
/** A reason and the log line that shows it. */
export interface Diagnosis {
    reason: CrashReason;
    detail: string;
}
/**
 * Find the log line that explains a failure.
 *
 * llama.cpp usually prints the specific error (`error loading model: …`)
 * before a generic summary (`failed to load model`), so among the lines that
 * show a reason, one that says `error` wins over the latest one.
 * @param lines - the last log lines, oldest first.
 * @returns the first matching reason by priority, with the line that shows it best.
 */
export declare function diagnoseLog(lines: readonly string[]): Diagnosis | undefined;
/**
 * Explain one process exit.
 * @param exit - exit code and signal of the process.
 * @param lines - the last log lines, oldest first.
 * @returns the reason and the line that names it (empty when only the signal tells).
 */
export declare function diagnoseExit(exit: {
    code: number | null;
    signal: string | null;
}, lines: readonly string[]): Diagnosis;
