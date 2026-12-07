/**
 * Write host-owned fields (`status`) into this plugin's settings row, one
 * write at a time, outside any open settings transaction. Adapted from
 * dsh-assistant's `SettingsWriter`.
 * @module dsh-llama-cpp/host/status-writer
 */
/** The part of the `settings` service this module uses. */
export interface SettingsLike {
    describe(options?: {
        redactSecrets?: boolean;
    }): readonly {
        ns: string;
    }[];
    mutate(ns: string, ops: readonly {
        op: 'set';
        path: readonly string[];
        value: unknown;
    }[]): Promise<unknown>;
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
export declare function outsideTransactions(hmr: unknown): <T>(run: () => T) => T;
/** Serial writer for host-owned fields of one settings row. */
export declare class SettingsWriter {
    private readonly settings;
    private readonly namespace;
    private readonly warn;
    private readonly outside;
    private queue;
    /**
     * @param settings - the settings service, read at write time.
     * @param namespace - this plugin's settings namespace.
     * @param warn - reports a write that failed for good.
     * @param outside - runs a call outside any open settings transaction.
     */
    constructor(settings: () => SettingsLike | undefined, namespace: string, warn: (message: string) => void, outside?: <T>(run: () => T) => T);
    private ns;
    /**
     * Queue one write. Each field replaces what is stored (`set`, never a merge).
     * @param patch - computes the fields to set at write time, or undefined to skip.
     * @returns a promise that settles when this write is done.
     */
    write(patch: () => Record<string, unknown> | undefined): Promise<void>;
}
