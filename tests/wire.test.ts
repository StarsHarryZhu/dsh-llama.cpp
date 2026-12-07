import { describe, expect, it } from 'vitest'
import type { GenerateOptions, RequestMessage } from '@deepseek-ai/dsh-llm'
import { chatMessages, chatRequest, effortsOf, resolveThinking, thinkingFields, type WireTarget } from '../src/host/wire.ts'

const image = { attachmentId: 'sha256:0123456789abcdef', mediaType: 'image/png', bytes: 3, width: 2, height: 2, name: 'shot.png' } as const
const target = (patch: Partial<WireTarget> = {}): WireTarget => ({
  model: 'm', vision: false, thinking: { kind: 'none' }, defaultMaxTokens: 1000,
  readImage: async () => ({ data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' }),
  ...patch,
})
const options = (messages: unknown[], extra: Partial<GenerateOptions> = {}): GenerateOptions => ({
  provider: 'llama-cpp', model: 'm', messages: messages as RequestMessage[], ...extra,
})
const user = (...content: unknown[]) => ({ role: 'user', content })
const text = (value: string) => ({ type: 'text', text: value })

describe('request conversion', () => {
  it('puts leading system text in the system prompt and later system text in a user reminder', async () => {
    const messages = await chatMessages(options([
      { role: 'developer', content: [text('Rules.')] },
      user(text('hi')),
      { role: 'assistant', content: [text('hello')] },
      { role: 'developer', content: [text('Note </system-reminder> this.')] },
      user(text('next')),
    ], { system: 'You are a test.' }), target())
    expect(messages).toEqual([
      { role: 'system', content: 'You are a test.\n\nRules.' },
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
      { role: 'user', content: '<system-reminder>\nNote <\\/system-reminder> this.\n</system-reminder>\n\nnext' },
    ])
  })

  it('replays tool calls with their reasoning and returns tool results', async () => {
    const messages = await chatMessages(options([
      user(text('list')),
      { role: 'assistant', content: [{ type: 'reasoning', text: 'I should list.' }, { type: 'tool-call', id: 'c1', name: 'ls', arguments: '{}' }] },
      { role: 'tool', toolCallId: 'c1', content: [text('a.txt')] },
      { role: 'tool', toolCallId: 'c2', isError: true, content: [text('denied')] },
    ]), target())
    expect(messages.slice(1)).toEqual([
      { role: 'assistant', content: null, reasoning_content: 'I should list.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ls', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'a.txt' },
      { role: 'tool', tool_call_id: 'c2', content: 'Error: denied' },
    ])
  })

  it('sends images as data URLs to a vision model and as placeholders otherwise', async () => {
    const withVision = await chatMessages(options([user(text('look'), { type: 'image', attachment: image })]), target({ vision: true }))
    expect(withVision[0]).toEqual({ role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } }] })
    const textOnly = await chatMessages(options([user(text('look'), { type: 'image', attachment: image })]), target())
    expect(textOnly[0]?.content).toMatch(/^look\n\n\[image omitted because this model accepts text only/u)
    const offloaded = await chatMessages(options([user({ type: 'image', attachment: image, offloaded: true })]), target({ vision: true }))
    expect(offloaded[0]?.content).toMatch(/image omitted to fit request image limits/u)
  })

  it('moves images from tool results into one user message after the tool group', async () => {
    const messages = await chatMessages(options([
      user(text('screenshot')),
      { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'shot', arguments: '{}' }, { type: 'tool-call', id: 'c2', name: 'shot', arguments: '{}' }] },
      { role: 'tool', toolCallId: 'c1', content: [{ type: 'image', attachment: image }] },
      { role: 'tool', toolCallId: 'c2', content: [text('ok')] },
    ]), target({ vision: true }))
    expect(messages.map(message => message.role)).toEqual(['user', 'assistant', 'tool', 'tool', 'user'])
    expect(messages[2]?.content).toBe('(image result follows)')
    expect(messages[4]?.content).toEqual([{ type: 'text', text: 'Images returned by the tool calls above:' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } }])
  })

  it('builds a streaming body with tools, limits and stop words, without deferred tools', async () => {
    const body = await chatRequest(options([user(text('x'))], {
      tools: [{ name: 'a', description: 'A', parameters: { type: 'object' } }, { name: 'b', description: 'B', parameters: {}, deferLoading: true }],
      temperature: 0.2, stop: ['END'],
    }), target())
    expect(body).toMatchObject({
      model: 'm', stream: true, stream_options: { include_usage: true }, max_tokens: 1000, cache_prompt: true, temperature: 0.2, stop: ['END'],
      tools: [{ type: 'function', function: { name: 'a', description: 'A', parameters: { type: 'object' } } }],
    })
  })
})

describe('thinking control', () => {
  const runtime = { ctxPerSlot: 1, slots: 1, vision: false, reasoningLevels: [] as string[], thinking: false, modelPath: '', build: '' }

  it('follows what the template reports in automatic mode', () => {
    expect(resolveThinking('auto', runtime)).toEqual({ kind: 'none' })
    expect(resolveThinking('auto', { ...runtime, thinking: true })).toEqual({ kind: 'toggle' })
    expect(resolveThinking('auto', { ...runtime, thinking: true, reasoningLevels: ['low', 'high'] })).toEqual({ kind: 'levels', levels: ['low', 'high'] })
    expect(resolveThinking('levels', runtime)).toEqual({ kind: 'levels', levels: ['low', 'medium', 'high'] })
    expect(resolveThinking('none', { ...runtime, thinking: true })).toEqual({ kind: 'none' })
  })

  it('maps efforts to request fields', () => {
    expect(effortsOf({ kind: 'toggle' })?.map(effort => effort.id)).toEqual(['off', 'on'])
    expect(thinkingFields({ kind: 'toggle' }, 'on')).toEqual({ chat_template_kwargs: { enable_thinking: true } })
    expect(thinkingFields({ kind: 'levels', levels: ['low'] }, 'off')).toEqual({ reasoning_effort: 'none' })
    expect(thinkingFields({ kind: 'levels', levels: ['low'] }, 'low')).toEqual({ reasoning_effort: 'low' })
    expect(thinkingFields({ kind: 'toggle' }, undefined)).toEqual({})
  })
})
