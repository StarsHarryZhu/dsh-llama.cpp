/**
 * Translate llama-server's streamed chat completion (OpenAI SSE) into DSH
 * stream chunks, and its HTTP errors into stable failure codes.
 * @module dsh-llama-cpp/host/sse
 */
import { CONTEXT_WINDOW_EXCEEDED_CODE, isContextWindowExceededError, LlmError } from '@deepseek-ai/dsh-llm';
/** Failure code for a request whose model process ended; not in the default retry list. */
export const MODEL_EXITED_CODE = 'LLAMA_CPP_MODEL_EXITED';
/**
 * Split an SSE byte stream into the `data:` payloads of its events.
 * @param body - the response body.
 * @returns each event's data, in order.
 */
export async function* sseData(body) {
    const decoder = new TextDecoder();
    let buffer = '';
    const reader = body.getReader();
    try {
        while (true) {
            const { done, value } = await reader.read();
            buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
            buffer = buffer.replace(/\r\n?/gu, '\n');
            let boundary;
            while ((boundary = buffer.indexOf('\n\n')) !== -1) {
                const event = buffer.slice(0, boundary);
                buffer = buffer.slice(boundary + 2);
                const data = event.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /u, '')).join('\n');
                if (data !== '')
                    yield data;
            }
            if (done) {
                const data = buffer.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /u, '')).join('\n');
                if (data !== '')
                    yield data;
                return;
            }
        }
    }
    finally {
        reader.releaseLock();
    }
}
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
/**
 * Map an OpenAI usage object to DSH's disjoint counts.
 * @param usage - the `usage` field of the last chunk.
 * @returns token usage, or undefined when the counts are missing.
 */
export function usageOf(usage) {
    if (!isRecord(usage))
        return undefined;
    const prompt = usage.prompt_tokens;
    const completion = usage.completion_tokens;
    if (typeof prompt !== 'number' || typeof completion !== 'number')
        return undefined;
    const details = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
    const cached = typeof details.cached_tokens === 'number' && details.cached_tokens > 0 && details.cached_tokens <= prompt ? details.cached_tokens : 0;
    const completionDetails = isRecord(usage.completion_tokens_details) ? usage.completion_tokens_details : {};
    const reasoning = completionDetails.reasoning_tokens;
    return {
        inputTokens: prompt - cached,
        outputTokens: completion,
        totalTokens: prompt + completion,
        ...cached > 0 ? { cacheReadTokens: cached } : {},
        ...typeof reasoning === 'number' && reasoning > 0 ? { reasoningTokens: reasoning } : {},
    };
}
/**
 * Turn an error body from llama-server into a failure.
 * @param status - HTTP status.
 * @param text - response body.
 * @returns the error to throw.
 */
export function httpError(status, text) {
    let message = text.trim();
    let type = '';
    try {
        const parsed = JSON.parse(text);
        const error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : undefined;
        if (error !== undefined) {
            if (typeof error.message === 'string')
                message = error.message;
            if (typeof error.type === 'string')
                type = error.type;
        }
    }
    catch (_notJson) {
        // A plain-text body is already the message.
    }
    const summary = `llama.cpp: ${message || `HTTP ${status}`}`.slice(0, 2000);
    const validStatus = status >= 100 && status <= 599 ? { status } : {};
    if (type === 'exceed_context_size_error' || isContextWindowExceededError(message))
        return new LlmError(summary, CONTEXT_WINDOW_EXCEEDED_CODE, validStatus);
    if (status === 401 || status === 403)
        return new LlmError(summary, 'AUTH', validStatus);
    if (status === 503 || status >= 500)
        return new LlmError(summary, 'SERVER', validStatus);
    return new LlmError(summary, 'INVALID_REQUEST', validStatus);
}
/**
 * Translate the data payloads of one streamed completion.
 * @param events - SSE data payloads.
 * @param newId - makes a tool-call id when the server sends none.
 * @returns DSH chunks, ending with usage (when reported) and finish.
 * @throws LlmError when the server reports an error or the stream ends early.
 */
export async function* translate(events, newId) {
    let nextIndex = 0;
    let current;
    const tools = new Map();
    let finishReason;
    let usage;
    let completed = false;
    const closeCurrent = function* () {
        if (current === undefined)
            return;
        const block = current.kind === 'text' ? { type: 'text', text: current.text } : { type: 'reasoning', text: current.text };
        yield { type: 'block-end', index: current.index, block };
        current = undefined;
    };
    const append = function* (kind, text) {
        let block = current;
        if (block === undefined || block.kind !== kind) {
            yield* closeCurrent();
            block = { index: nextIndex++, kind, text: '' };
            current = block;
            yield { type: 'block-start', index: block.index, blockType: kind };
        }
        block.text += text;
        yield kind === 'text' ? { type: 'text-delta', index: block.index, text } : { type: 'reasoning-delta', index: block.index, text };
    };
    for await (const data of events) {
        if (data.trim() === '[DONE]') {
            completed = true;
            break;
        }
        let chunk;
        try {
            chunk = JSON.parse(data);
        }
        catch (_partialEvent) {
            continue;
        }
        if (!isRecord(chunk))
            continue;
        if (isRecord(chunk.error)) {
            const error = chunk.error;
            throw httpError(typeof error.code === 'number' ? error.code : 500, JSON.stringify({ error }));
        }
        const reported = usageOf(chunk.usage);
        if (reported !== undefined)
            usage = reported;
        const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
        const choice = choices.find(entry => isRecord(entry));
        if (choice === undefined)
            continue;
        const delta = isRecord(choice.delta) ? choice.delta : {};
        if (typeof delta.reasoning_content === 'string' && delta.reasoning_content !== '')
            yield* append('reasoning', delta.reasoning_content);
        if (typeof delta.content === 'string' && delta.content !== '')
            yield* append('text', delta.content);
        if (Array.isArray(delta.tool_calls)) {
            yield* closeCurrent();
            for (const call of delta.tool_calls) {
                if (!isRecord(call))
                    continue;
                const key = typeof call.index === 'number' ? call.index : 0;
                const fn = isRecord(call.function) ? call.function : {};
                let state = tools.get(key);
                if (state === undefined) {
                    state = { index: nextIndex++, id: typeof call.id === 'string' && call.id !== '' ? call.id : newId(), name: '', args: '' };
                    tools.set(key, state);
                    yield { type: 'block-start', index: state.index, blockType: 'tool-call' };
                }
                const name = typeof fn.name === 'string' ? fn.name : '';
                const args = typeof fn.arguments === 'string' ? fn.arguments : '';
                const firstName = name !== '' && state.name === '';
                if (firstName)
                    state.name = name;
                state.args += args;
                if (firstName || args !== '') {
                    yield {
                        type: 'tool-call-delta',
                        index: state.index,
                        id: state.id,
                        ...firstName ? { name } : {},
                        argumentsDelta: args,
                    };
                }
            }
        }
        if (typeof choice.finish_reason === 'string')
            finishReason = choice.finish_reason;
    }
    if (!completed && finishReason === undefined) {
        throw new LlmError('llama.cpp stream ended before the response was complete', 'TRANSPORT');
    }
    yield* closeCurrent();
    for (const state of [...tools.values()].sort((a, b) => a.index - b.index)) {
        yield {
            type: 'block-end',
            index: state.index,
            block: { type: 'tool-call', id: state.id, name: state.name, arguments: state.args === '' ? '{}' : state.args },
        };
    }
    if (usage !== undefined)
        yield { type: 'usage', usage };
    if (finishReason === 'length')
        yield { type: 'finish', reason: { kind: 'max-tokens' } };
    else if (tools.size > 0 || finishReason === 'tool_calls')
        yield { type: 'finish', reason: { kind: 'tool-calls' } };
    else
        yield { type: 'finish', reason: { kind: 'stop' } };
}
