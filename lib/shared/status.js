/**
 * The `status` setting: written only by the host, read by the settings page.
 * Every write replaces the whole value, so the page always sees one consistent
 * picture of the engine and every model process.
 * @module dsh-llama-cpp/shared/status
 */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
/**
 * Read the stored status leniently: the page must keep rendering whatever an older or newer host wrote.
 * @param value - the stored `status` setting.
 * @returns a status with a models map.
 */
export function readStatus(value) {
    if (!isRecord(value))
        return { models: {} };
    const models = {};
    if (isRecord(value.models)) {
        for (const [id, entry] of Object.entries(value.models)) {
            if (isRecord(entry) && typeof entry.state === 'string')
                models[id] = entry;
        }
    }
    return {
        ...isRecord(value.engine) ? { engine: value.engine } : {},
        ...typeof value.logsDir === 'string' ? { logsDir: value.logsDir } : {},
        ...typeof value.updatedAt === 'string' ? { updatedAt: value.updatedAt } : {},
        models,
    };
}
