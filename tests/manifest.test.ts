import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const manifest = JSON.parse(read('package.json')) as Record<string, any>

describe('package identity', () => {
  it('is dsh-llama-cpp 0.2.0 for DeepSeek Harness 0.3.0, prereleases included, up to 0.3.1', () => {
    expect(manifest.name).toBe('dsh-llama-cpp')
    expect(manifest.version).toBe('0.2.0')
    expect(manifest.engines.dsh).toBe('>=0.3.0-0 <0.3.1-0')
    expect(manifest.peerDependencies['@deepseek-ai/dsh-llm']).toBe(manifest.engines.dsh)
  })

  it('has a web browser half for its settings page and no runtime dependency', () => {
    expect(manifest.dsh.client.platform).toBe('web')
    expect(manifest.exports['./client'].default).toBe('./lib/client.js')
    expect(manifest.dependencies).toEqual({})
  })

  it('shows a title on the Plugins page in both languages', () => {
    expect(JSON.parse(read('locale/en.json')).meta.title).toBe('llama.cpp local models')
    expect(JSON.parse(read('locale/zh.json')).meta.title).toBe('本地模型（llama.cpp）')
  })

  it('inserts one top-level row named after the package', () => {
    expect(read('cordis.patch.yml')).toMatch(/- insert:\n\s+- id: dsh-llama-cpp\n\s+name: dsh-llama-cpp\n/u)
  })

  it('pins the engine source to one upstream commit', () => {
    const lock = JSON.parse(read('engine/engine.lock.json')) as Record<string, any>
    expect(lock.repository).toBe('https://github.com/ggml-org/llama.cpp')
    expect(lock.commit).toMatch(/^[0-9a-f]{40}$/u)
    expect(lock.tag).toBe(`b${lock.buildNumber}`)
    expect(lock.cmakeArgs).toContain('-DBUILD_SHARED_LIBS=OFF')
    expect(lock.exclude).toContain('models/')
  })

  it('ships the built halves', () => {
    expect(read('lib/index.js')).toContain('export const name = PLUGIN_ID')
    expect(read('lib/shared/settings.js')).toContain("export const PLUGIN_ID = 'dsh-llama-cpp'")
    expect(read('lib/client.js')).toContain('id: "dsh-llama-cpp"')
  })
})
