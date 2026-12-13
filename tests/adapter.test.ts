import { afterEach, describe, expect, it } from 'vitest'
import { CONTEXT_WINDOW_EXCEEDED_CODE, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { LlamaCppAdapter } from '../src/host/adapter.ts'
import { MODEL_EXITED_CODE } from '../src/host/sse.ts'
import { model, testManager } from './helpers.ts'

const managers: Array<ReturnType<typeof testManager>> = []
afterEach(async () => {
  await Promise.all(managers.splice(0).map(test => test.manager.dispose()))
})

async function running(env: Record<string, string> = {}, patch = {}) {
  const test = testManager({ models: [model(patch)], env })
  managers.push(test)
  await test.manager.start('fake')
  const adapter = new LlamaCppAdapter({
    running: id => test.manager.running(id),
    listRunning: () => test.manager.listRunning(),
    lastExit: id => test.manager.lastExit(id),
    readImage: () => undefined,
  })
  return { test, adapter }
}

function request(text: string, extra: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: 'llama-cpp',
    model: 'fake',
    system: 'You are a test.',
    messages: [{ role: 'user', content: [{ type: 'text', text }] }],
    ...extra,
  }
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

describe('llama-cpp provider', () => {
  it('lists only running models with their live facts', async () => {
    const { test, adapter } = await running()
    expect(await adapter.listModels('llama-cpp')).toEqual([expect.objectContaining({ id: 'fake', name: 'Fake model', inputModalities: ['text'] })])
    const info = await adapter.resolveModel('llama-cpp', 'fake')
    expect(info.context?.contextWindow).toBe(8192)
    expect(info.defaultMaxTokens).toBe(4096)
    expect(info.reasoning).toBeUndefined()
    await test.manager.stop('fake')
    expect(await adapter.listModels('llama-cpp')).toEqual([])
    await expect(adapter.resolveModel('llama-cpp', 'fake')).rejects.toMatchObject({ code: MODEL_EXITED_CODE })
  })

  it('offers the template\'s reasoning levels and sends the chosen one', async () => {
    const { adapter } = await running({ FAKE_LEVELS: 'low,medium,high' })
    const info = await adapter.resolveModel('llama-cpp', 'fake')
    expect(info.reasoning?.efforts.map(effort => effort.id)).toEqual(['off', 'low', 'medium', 'high'])
    const prepared = await adapter.prepareCall('llama-cpp', 'fake')
    const chunks = await collect(prepared.stream(request('hi', { reasoningEffort: 'high' as never })))
    const text = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => (chunk as { text: string }).text).join('')
    expect(text).toContain('"effort":"high"')
  })

  it('offers an on/off switch when the template only supports thinking', async () => {
    const { adapter } = await running({ FAKE_THINKING: '1' })
    const info = await adapter.resolveModel('llama-cpp', 'fake')
    expect(info.reasoning?.efforts.map(effort => effort.id)).toEqual(['off', 'on'])
    const chunks = await collect(adapter.stream(request('hi', { reasoningEffort: 'off' as never })))
    const text = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => (chunk as { text: string }).text).join('')
    expect(text).toContain('"kwargs":{"enable_thinking":false}')
  })

  it('streams reasoning, text, usage and the finish in order', async () => {
    const { adapter } = await running()
    const chunks = await collect(adapter.stream(request('hello')))
    expect(chunks.map(chunk => chunk.type)).toEqual([
      'block-start', 'reasoning-delta', 'reasoning-delta', 'block-end',
      'block-start', 'text-delta', 'text-delta', 'block-end',
      'usage', 'finish',
    ])
    expect(chunks.find(chunk => chunk.type === 'block-end')).toMatchObject({ block: { type: 'reasoning', text: 'Thinking about it.' } })
    expect(chunks.find(chunk => chunk.type === 'usage')).toMatchObject({ usage: { inputTokens: 20, cacheReadTokens: 100, outputTokens: 12, totalTokens: 132 } })
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('assembles a streamed tool call', async () => {
    const { adapter } = await running()
    const chunks = await collect(adapter.stream(request('use a TOOL', {
      tools: [{ name: 'list_files', description: 'List files', parameters: { type: 'object', properties: { path: { type: 'string' } } } }],
    })))
    const end = chunks.filter(chunk => chunk.type === 'block-end').at(-1)
    expect(end).toEqual({ type: 'block-end', index: 1, block: { type: 'tool-call', id: 'call_fake1', name: 'list_files', arguments: '{"path":"."}' } })
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
  })

  it('maps a context overflow to the code compaction reacts to', async () => {
    const { adapter } = await running()
    await expect(collect(adapter.stream(request('OVERFLOW')))).rejects.toMatchObject({ code: CONTEXT_WINDOW_EXCEEDED_CODE, failure: { status: 400 } })
  })

  it('reports a crash during a request as the model having exited, with the signal', async () => {
    const { test, adapter } = await running()
    const error = await collect(adapter.stream(request('please CRASH'))).then(() => undefined, (failure: unknown) => failure)
    expect(error).toMatchObject({ code: MODEL_EXITED_CODE })
    expect(String((error as Error).message)).toMatch(/exited \(segfault, signal SIGSEGV\)/u)
    expect(test.manager.running('fake')).toBeUndefined()
    expect(await adapter.listModels('llama-cpp')).toEqual([])
  })

  it('refuses a call prepared for a process that has since been replaced', async () => {
    const { test, adapter } = await running()
    const prepared = await adapter.prepareCall('llama-cpp', 'fake')
    await test.manager.stop('fake')
    await test.manager.start('fake')
    await expect(collect(prepared.stream(request('hi')))).rejects.toMatchObject({ code: MODEL_EXITED_CODE })
  })

  it('asks for request images in DSH 0.3\'s shape, unshrunk', async () => {
    const { adapter } = await running()
    const image = { attachmentId: 'a', width: 640, height: 480, bytes: 12345, mediaType: 'image/png' } as never
    expect(adapter.imageRequestTarget('llama-cpp', 'fake', image)).toMatchObject({ width: 640, height: 480, maxImageBytes: 12345, imageTargetBytes: 12345 })
  })
})
