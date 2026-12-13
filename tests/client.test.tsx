// @vitest-environment jsdom
/**
 * The browser half through its real registration path: the built bundle is
 * loaded as the page loads it, `apply(ctx)` runs as cordis runs it, and the
 * settings page renders with real React over a fake settings form.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import * as JsxRuntime from 'react/jsx-runtime'
import * as ReactDom from 'react-dom'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { changes, readValues, uniqueId } from '../src/client/settings.tsx'
import type { PathOp } from '../src/client/host.ts'
import { MODEL_DEFAULTS } from '../src/shared/settings.ts'

type Component = (props: Record<string, unknown>) => React.ReactNode

function loadClient(stored: Record<string, unknown>) {
  const source = readFileSync(join(import.meta.dirname, '..', 'lib', 'client.js'), 'utf8')
  let registration: { id: string; factory: (require: (request: string) => unknown) => Record<string, unknown> } | undefined
  new Function('window', source)({ __ModuleLoader__: { load: (value: never) => { registration = value } } })
  if (registration === undefined) throw new Error('the bundle did not register itself')
  const exports = registration.factory((request) => {
    if (request === 'react') return React
    if (request === 'react/jsx-runtime') return JsxRuntime
    if (request === 'react-dom') return ReactDom
    throw new Error(`no module ${request}`)
  })
  const registrations: Array<Record<string, unknown>> = []
  const mutations: PathOp[][] = []
  let snapshot = { status: 'ready', value: stored, writable: true, revision: 1 }
  const listeners = new Set<() => void>()
  const form = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
    mutate: async (ops: PathOp[]) => {
      mutations.push(ops)
      const value = { ...snapshot.value }
      for (const op of ops) if (op.op === 'set') value[op.path[0] as string] = op.value
      snapshot = { ...snapshot, value, revision: snapshot.revision + 1 }
      for (const listener of listeners) listener()
      return true
    },
  }
  const host = (value: Record<string, unknown>) => {
    snapshot = { ...snapshot, value: { ...snapshot.value, ...value }, revision: snapshot.revision + 1 }
    for (const listener of listeners) listener()
  }
  const services: Record<string, unknown> = {
    slots: {
      inject: (_name: string, callback: () => unknown) => { callback() },
      register: (options: Record<string, unknown>, component: unknown) => { registrations.push({ ...options, component }); return () => undefined },
    },
    locale: { register: () => () => undefined },
    configForms: { get: (id: string) => { if (id !== 'dsh-llama-cpp') throw new Error(`unexpected form ${id}`); return form } },
  }
  const ctx = {
    get: (name: string) => services[name],
    effect: (execute: () => unknown) => { execute() },
    inject: (deps: string[], callback: (scope: typeof ctx) => void) => { if (deps.every(dep => services[dep] !== undefined)) callback(ctx) },
  }
  ;(exports.apply as (ctx: unknown) => void)(ctx)
  const entry = registrations.find(item => item.name === 'plugins.bundle.config')
  if (entry === undefined) throw new Error('no settings page registered')
  const block = registrations.find(item => item.name === 'settings.models.footer')
  if (block === undefined) throw new Error('no Settings → Models block registered')
  return { Settings: entry.component as Component, ModelsBlock: block.component as Component, block, mutations, host }
}

const qwen = { ...MODEL_DEFAULTS, id: 'qwen4', name: 'Qwen4 35B', source: 'hf', repo: 'unsloth/Qwen4-35B-A3B-GGUF:UD-IQ2_M' }

afterEach(() => { cleanup() })

describe('settings page', () => {
  it('summarizes the models and how many run', () => {
    const { Settings } = loadClient({ models: [qwen], status: { models: { qwen4: { state: 'running' } } } })
    render(<Settings view="summary" />)
    expect(document.body.textContent).toBe('1 models, 1 running')
  })

  it('saves pending edits before it asks the host to start a model', async () => {
    const { Settings, mutations } = loadClient({ models: [qwen], status: { engine: { found: true, bundled: true, path: '/e', tag: 'b13041', version: '1.1.1' }, models: {} } })
    render(<Settings view="page" />)
    fireEvent.click(screen.getAllByText('Basics')[0] as HTMLElement)
    fireEvent.change(screen.getByDisplayValue('Qwen4 35B'), { target: { value: 'Qwen4' } })
    await act(async () => { fireEvent.click(screen.getByText('Start')) })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(mutations[0]?.[0]).toMatchObject({ op: 'set', path: ['models'] })
    expect((mutations[0]?.[0] as { value: Array<{ name: string }> }).value[0]?.name).toBe('Qwen4')
    expect(mutations[1]?.[0]).toMatchObject({ op: 'set', path: ['request'], value: { action: 'start', modelId: 'qwen4' } })
  })

  it('shows live status pushed by the host, and a crash with its reason and log', async () => {
    const { Settings, host } = loadClient({ models: [qwen], status: { engine: { found: true, bundled: true, path: '/e' }, models: {} } })
    render(<Settings view="page" />)
    await act(async () => { host({ status: { engine: { found: true, bundled: true, path: '/e' }, models: { qwen4: { state: 'running', port: 5000, runtime: { ctxPerSlot: 32768, slots: 1, vision: false, reasoningLevels: [], thinking: true, modelPath: '', build: '' } } } } }) })
    expect(screen.getByText('Running')).toBeTruthy()
    expect(document.body.textContent).toContain('Context 32,768 tokens · 1 slots · port 5000 · thinking on/off')
    expect(screen.getByText('Stop')).toBeTruthy()
    await act(async () => {
      host({ status: { engine: { found: true, bundled: true, path: '/e' }, logsDir: '/logs', models: { qwen4: { state: 'exited', lastExit: { code: null, signal: 'SIGSEGV', reason: 'segfault', detail: '', logTail: ['last line'], at: '' } } } } })
    })
    expect(document.body.textContent).toContain('The model exited: segmentation fault (crash)')
    expect(document.body.textContent).toContain('The process was ended by SIGSEGV')
    expect(document.body.textContent).toContain('last line')
    expect(screen.getByText('Start')).toBeTruthy()
  })

  it('tells how to build the engine when it is missing and disables starting', () => {
    const { Settings } = loadClient({ models: [qwen], status: { engine: { found: false, bundled: true, path: '/x/llama-server', problem: 'not-built' }, models: {} } })
    render(<Settings view="page" />)
    expect(document.body.textContent).toContain('node scripts/engine.mjs build')
    expect((screen.getByText('Start') as HTMLButtonElement).disabled).toBe(true)
  })

  it('adds a model with a fresh id', async () => {
    const { Settings, mutations } = loadClient({ models: [qwen], status: { models: {} } })
    render(<Settings view="page" />)
    fireEvent.click(screen.getByText('Add model'))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)) })
    const saved = (mutations[0]?.[0] as { value: Array<{ id: string }> }).value
    expect(saved.map(entry => entry.id)).toEqual(['qwen4', 'model'])
  })
})

describe('Settings → Models block', () => {
  it('shows the same settings at the bottom of the Models page and starts models from there', async () => {
    const { ModelsBlock, block, mutations } = loadClient({ models: [qwen], status: { engine: { found: true, bundled: true, path: '/e' }, models: {} } })
    expect(block).toMatchObject({ id: 'dsh-llama-cpp', locale: 'dsh-llama-cpp' })
    render(<ModelsBlock />)
    expect(screen.getByText('Local models (llama.cpp)')).toBeTruthy()
    expect(document.body.textContent).toContain('Qwen4 35B')
    await act(async () => { fireEvent.click(screen.getByText('Start')) })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(mutations.flat().find(op => op.path[0] === 'request')).toMatchObject({ op: 'set', value: { action: 'start', modelId: 'qwen4' } })
  })
})

describe('form values', () => {
  it('writes only the fields that changed', () => {
    const stored = readValues({ models: [qwen], enginePath: '' })
    expect(changes(stored, stored)).toEqual([])
    expect(changes(stored, { ...stored, globals: { ...stored.globals, enginePath: '/e' } })).toEqual([{ op: 'set', path: ['enginePath'], value: '/e' }])
  })

  it('picks unused ids', () => {
    expect(uniqueId('model', [{ ...MODEL_DEFAULTS, id: 'model' }, { ...MODEL_DEFAULTS, id: 'model-2' }])).toBe('model-3')
  })
})
