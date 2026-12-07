/**
 * Translate llama-server's streamed chat completion (OpenAI SSE) into DSH
 * stream chunks, and its HTTP errors into stable failure codes.
 * @module dsh-llama-cpp/host/sse
 */
import { LlmError } from '@deepseek-ai/dsh-llm';
import type { StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm';
/** Failure code for a request whose model process ended; not in the default retry list. */
export declare const MODEL_EXITED_CODE = "LLAMA_CPP_MODEL_EXITED";
/**
 * Split an SSE byte stream into the `data:` payloads of its events.
 * @param body - the response body.
 * @returns each event's data, in order.
 */
export declare function sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string>;
/**
 * Map an OpenAI usage object to DSH's disjoint counts.
 * @param usage - the `usage` field of the last chunk.
 * @returns token usage, or undefined when the counts are missing.
 */
export declare function usageOf(usage: unknown): TokenUsage | undefined;
/**
 * Turn an error body from llama-server into a failure.
 * @param status - HTTP status.
 * @param text - response body.
 * @returns the error to throw.
 */
export declare function httpError(status: number, text: string): LlmError;
/**
 * Translate the data payloads of one streamed completion.
 * @param events - SSE data payloads.
 * @param newId - makes a tool-call id when the server sends none.
 * @returns DSH chunks, ending with usage (when reported) and finish.
 * @throws LlmError when the server reports an error or the stream ends early.
 */
export declare function translate(events: AsyncIterable<string>, newId: () => string): AsyncGenerator<StreamChunk>;
