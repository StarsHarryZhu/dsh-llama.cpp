import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { argsHash, buildLaunch, modelArgs, splitArgs } from '../src/host/args.ts'
import { readModel, readModels, readRequest, slugify } from '../src/shared/settings.ts'
import { model } from './helpers.ts'

const globals = { enginePath: '', modelsDir: '', logsDir: '' }

describe('command line', () => {
  it('splits extra arguments like a shell', () => {
    expect(splitArgs(`--mlock  --override-kv 'a b=c' -x "q\\"d" e\\ f`)).toEqual(['--mlock', '--override-kv', 'a b=c', '-x', 'q"d', 'e f'])
    expect(splitArgs('')).toEqual([])
    expect(() => splitArgs('--x "open')).toThrow(/unclosed/u)
  })

  it('leaves llama.cpp defaults out so --fit can still adjust them', () => {
    expect(modelArgs(model({ ctxSize: 0, parallel: -1 }))).toEqual(['--alias', 'fake', '--model', '/models/fake.gguf'])
  })

  it('maps every setting to the current flag names', () => {
    const args = modelArgs(model({
      mmproj: '/m/mmproj.gguf', ctxSize: 16384, gpuLayers: '40', fit: false, flashAttn: 'on', cacheTypeK: 'q8_0', cacheTypeV: 'q8_0',
      loadMode: 'mlock', parallel: 2, batchSize: 1024, ubatchSize: 256, threads: 8, temp: 0.6, topP: 0.95, topK: 20, minP: 0,
      repeatPenalty: 1.05, presencePenalty: 0.5, seed: 42, jinja: false, chatTemplate: 'chatml', chatTemplateFile: '/t.jinja',
      reasoningFormat: 'deepseek', reasoning: 'off', reasoningBudget: 512, extraArgs: '--no-warmup',
    }))
    expect(args.join(' ')).toBe([
      '--alias fake --model /models/fake.gguf --mmproj /m/mmproj.gguf --ctx-size 16384 --n-gpu-layers 40 --fit off',
      '--flash-attn on --cache-type-k q8_0 --cache-type-v q8_0 --load-mode mlock --parallel 2 --batch-size 1024 --ubatch-size 256',
      '--threads 8 --temp 0.6 --top-p 0.95 --top-k 20 --min-p 0 --repeat-penalty 1.05 --presence-penalty 0.5 --seed 42 --no-jinja',
      '--chat-template chatml --chat-template-file /t.jinja --reasoning-format deepseek --reasoning off --reasoning-budget 512 --no-warmup',
    ].join(' '))
  })

  it('expands a leading ~ in file paths', () => {
    const args = modelArgs(model({ path: '~/m/a.gguf', mmproj: '~/m/p.gguf', chatTemplateFile: '~/t.jinja' }))
    expect(args).toContain(join(homedir(), 'm/a.gguf'))
    expect(args).toContain(join(homedir(), 'm/p.gguf'))
    expect(args).toContain(join(homedir(), 't.jinja'))
  })

  it('uses the Hugging Face repository flags for a repository source', () => {
    expect(modelArgs(model({ source: 'hf', repo: 'unsloth/Qwen4-35B-A3B-GGUF:UD-IQ2_M', mmprojAuto: false, offline: true, ctxSize: 0 })))
      .toEqual(['--alias', 'fake', '--hf-repo', 'unsloth/Qwen4-35B-A3B-GGUF:UD-IQ2_M', '--no-mmproj', '--offline', '--parallel', '1'])
  })

  it('binds to loopback with a key, without the web UI, and sets the cache only when asked', () => {
    const launch = buildLaunch(model({ ctxSize: 0 }), globals, { port: 4321, apiKey: 'k', logFile: '/l/fake.log' })
    expect(launch.args.slice(0, 10)).toEqual(['--host', '127.0.0.1', '--port', '4321', '--no-webui', '--log-file', '/l/fake.log', '--log-colors', 'off', '--alias'])
    expect(launch.args).not.toContain('k')
    expect(launch.env).toEqual({ LLAMA_API_KEY: 'k' })
    expect(buildLaunch(model(), { ...globals, modelsDir: '/hf' }, { port: 1, apiKey: 'k', logFile: 'f' }).env).toEqual({ LLAMA_API_KEY: 'k', LLAMA_CACHE: '/hf' })
    expect(buildLaunch(model(), { ...globals, modelsDir: '~/hf' }, { port: 1, apiKey: 'k', logFile: 'f' }).env.LLAMA_CACHE).toBe(join(homedir(), 'hf'))
  })

  it('fingerprints only what needs a restart', () => {
    expect(argsHash(model(), globals)).toBe(argsHash(model({ name: 'Renamed', maxOutputTokens: 100, thinkingControl: 'none', autoStart: true }), globals))
    expect(argsHash(model(), globals)).not.toBe(argsHash(model({ ctxSize: 4096 }), globals))
  })
})

describe('stored settings', () => {
  it('fills defaults and drops invalid values', () => {
    const read = readModel({ id: 'qwen', path: ' /a.gguf ', ctxSize: -5, gpuLayers: 'lots', cacheTypeK: 'q9', parallel: 0, temp: 'hot', topK: 20 })
    expect(read).toMatchObject({ id: 'qwen', name: 'qwen', path: '/a.gguf', ctxSize: 32768, gpuLayers: 'auto', cacheTypeK: 'f16', parallel: 1, temp: null, topK: 20 })
    expect(readModel({ id: 'Bad Id' })).toBeUndefined()
  })

  it('keeps the first of repeated ids', () => {
    expect(readModels([{ id: 'a', name: 'one' }, { id: 'a', name: 'two' }, 'junk']).map(entry => entry.name)).toEqual(['one'])
  })

  it('reads only well-formed requests', () => {
    expect(readRequest({ action: 'start', modelId: 'a', nonce: 'n' })).toEqual({ action: 'start', modelId: 'a', nonce: 'n' })
    expect(readRequest({ action: 'launch', modelId: 'a', nonce: 'n' })).toBeUndefined()
    expect(readRequest({ action: 'stop', modelId: 'a', nonce: '' })).toBeUndefined()
  })

  it('turns names into ids', () => {
    expect(slugify('Qwen4-35B-A3B-UD-IQ2_M.gguf')).toBe('qwen4-35b-a3b-ud-iq2_m')
    expect(slugify('  ')).toBe('model')
  })
})
