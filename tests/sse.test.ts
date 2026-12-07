import { describe, expect, it } from 'vitest'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { diagnoseExit } from '../src/host/crash.ts'
import { readProps } from '../src/host/server.ts'
import { httpError, sseData, translate, usageOf } from '../src/host/sse.ts'

function body(...parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part))
      controller.close()
    },
  })
}

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const item of items) out.push(item)
  return out
}

async function* data(...events: unknown[]): AsyncGenerator<string> {
  for (const event of events) yield typeof event === 'string' ? event : JSON.stringify(event)
}

const delta = (value: Record<string, unknown>, finish: string | null = null) => ({ choices: [{ index: 0, delta: value, finish_reason: finish }] })

describe('SSE stream', () => {
  it('splits events across arbitrary byte boundaries', async () => {
    expect(await all(sseData(body('data: {"a"', ':1}\r\n\r\ndata: [DO', 'NE]\n\n')))).toEqual(['{"a":1}', '[DONE]'])
    expect(await all(sseData(body(': comment\n\ndata: x\n')))).toEqual(['x'])
  })

  it('keeps two parallel tool calls apart and closes them in order', async () => {
    const chunks: StreamChunk[] = await all(translate(data(
      delta({ content: 'Checking.' }),
      delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'one', arguments: '{"x"' } }] }),
      delta({ tool_calls: [{ index: 1, function: { name: 'two', arguments: '{}' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }),
      delta({}, 'tool_calls'),
      '[DONE]',
    ), () => 'generated'))
    const ends = chunks.filter(chunk => chunk.type === 'block-end')
    expect(ends).toEqual([
      { type: 'block-end', index: 0, block: { type: 'text', text: 'Checking.' } },
      { type: 'block-end', index: 1, block: { type: 'tool-call', id: 'a', name: 'one', arguments: '{"x":1}' } },
      { type: 'block-end', index: 2, block: { type: 'tool-call', id: 'generated', name: 'two', arguments: '{}' } },
    ])
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
  })

  it('reports a length stop and an empty tool argument list', async () => {
    const chunks = await all(translate(data(delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'n' } }] }), delta({}, 'length'), '[DONE]'), () => 'g'))
    expect(chunks.find(chunk => chunk.type === 'block-end')).toMatchObject({ block: { arguments: '{}' } })
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'max-tokens' } })
  })

  it('fails when the stream ends before the response is complete', async () => {
    await expect(all(translate(data(delta({ content: 'Hal' })), () => 'g'))).rejects.toMatchObject({ code: 'TRANSPORT' })
  })

  it('raises an error event from the server', async () => {
    await expect(all(translate(data({ error: { code: 500, message: 'boom', type: 'server_error' } }), () => 'g'))).rejects.toMatchObject({ code: 'SERVER', message: 'llama.cpp: boom' })
  })

  it('maps usage to disjoint counts', () => {
    expect(usageOf({ prompt_tokens: 50, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 0 } })).toEqual({ inputTokens: 50, outputTokens: 5, totalTokens: 55 })
    expect(usageOf({ prompt_tokens: 50 })).toBeUndefined()
  })

  it('classifies HTTP errors', () => {
    expect(httpError(400, '{"error":{"message":"the request exceeds the available context size","type":"invalid_request_error"}}').code).toBe('CONTEXT_WINDOW_EXCEEDED')
    expect(httpError(503, '{"error":{"message":"Loading model"}}').code).toBe('SERVER')
    expect(httpError(400, 'bad json').code).toBe('INVALID_REQUEST')
    expect(httpError(401, '').code).toBe('AUTH')
  })
})

describe('server facts', () => {
  it('reads /props leniently', () => {
    expect(readProps({
      default_generation_settings: { n_ctx: 32768 }, total_slots: 2, modalities: { vision: true },
      chat_template_caps: { supports_thinking: true, reasoning_effort_levels: ['none', 'low', 'high'] }, model_path: '/m.gguf', build_info: 'b1',
    })).toEqual({ ctxPerSlot: 32768, slots: 2, vision: true, reasoningLevels: ['low', 'high'], thinking: true, modelPath: '/m.gguf', build: 'b1' })
    expect(readProps(undefined)).toMatchObject({ ctxPerSlot: 0, slots: 1, vision: false, reasoningLevels: [], thinking: false })
  })
})

describe('crash reasons', () => {
  it('prefers the specific log line over the signal', () => {
    expect(diagnoseExit({ code: null, signal: 'SIGABRT' }, ['x', '/src/ggml.c:123: GGML_ASSERT(n > 0) failed'])).toEqual({ reason: 'assert', detail: '/src/ggml.c:123: GGML_ASSERT(n > 0) failed' })
    expect(diagnoseExit({ code: 1, signal: null }, ['error: Address already in use'])).toMatchObject({ reason: 'port-in-use' })
    expect(diagnoseExit({ code: 1, signal: null }, ['common_download_file: required file is not available in cache (offline mode): x'])).toMatchObject({ reason: 'download-failed' })
    expect(diagnoseExit({ code: 1, signal: null }, ['gguf_init_from_file: failed to open GGUF file \'/x.gguf\' (No such file or directory)'])).toMatchObject({ reason: 'file-missing' })
  })

  it('falls back to the signal when the log says nothing', () => {
    expect(diagnoseExit({ code: null, signal: 'SIGSEGV' }, ['all good'])).toEqual({ reason: 'segfault', detail: '' })
    expect(diagnoseExit({ code: null, signal: 'SIGKILL' }, [])).toMatchObject({ reason: 'killed' })
    expect(diagnoseExit({ code: 3, signal: null }, ['something failed here'])).toEqual({ reason: 'unknown', detail: 'something failed here' })
  })
})
