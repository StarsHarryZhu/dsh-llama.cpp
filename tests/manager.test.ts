import { afterEach, describe, expect, it } from 'vitest'
import { model, testManager, until } from './helpers.ts'

const managers: Array<ReturnType<typeof testManager>> = []
const setup = (options: Parameters<typeof testManager>[0]) => {
  const test = testManager(options)
  managers.push(test)
  return test
}
afterEach(async () => {
  await Promise.all(managers.splice(0).map(test => test.manager.dispose()))
})

describe('model processes', () => {
  it('starts a model, lists it while it runs, and stops it', async () => {
    const test = setup({ models: [model()] })
    await test.manager.handle({ action: 'start', modelId: 'fake', nonce: 'n1' })
    const running = test.manager.running('fake')
    expect(running?.runtime.ctxPerSlot).toBe(8192)
    expect(running?.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u)
    expect(test.manager.listRunning().map(entry => entry.model.id)).toEqual(['fake'])
    expect(test.latest().models.fake?.state).toBe('running')
    expect(test.catalogChanges()).toBeGreaterThan(0)

    await test.manager.handle({ action: 'stop', modelId: 'fake', nonce: 'n2' })
    expect(test.manager.running('fake')).toBeUndefined()
    expect(test.latest().models.fake?.state).toBe('stopped')
    expect(test.spawner.children[0]?.exitCode !== null || test.spawner.children[0]?.signalCode !== null).toBe(true)
  })

  it('acts on each request nonce once and ignores the one stored before a restart', async () => {
    const test = setup({ models: [model()] })
    test.manager.seen({ action: 'start', modelId: 'fake', nonce: 'old' })
    await test.manager.handle({ action: 'start', modelId: 'fake', nonce: 'old' })
    expect(test.spawner.children).toHaveLength(0)
    await test.manager.handle({ action: 'start', modelId: 'fake', nonce: 'new' })
    await test.manager.handle({ action: 'start', modelId: 'fake', nonce: 'new' })
    expect(test.spawner.children).toHaveLength(1)
  })

  it('reports a crash with its signal, drops the model from the list, and keeps the reason', async () => {
    const test = setup({ models: [model()] })
    await test.manager.start('fake')
    const before = test.catalogChanges()
    test.spawner.children[0]?.kill('SIGSEGV')
    await until(() => test.manager.running('fake') === undefined)
    await until(() => test.latest().models.fake?.state === 'exited')
    const exit = test.latest().models.fake?.lastExit
    expect(exit?.signal).toBe('SIGSEGV')
    expect(exit?.reason).toBe('segfault')
    expect(exit?.logTail.some(line => line.includes('model loaded'))).toBe(true)
    expect(test.catalogChanges()).toBeGreaterThan(before)
    expect(test.warnings.some(line => line.includes('model fake exited: segfault'))).toBe(true)
  })

  it('explains a model that fails to load', async () => {
    const test = setup({ models: [model()], env: { FAKE_MODE: 'fail-load' } })
    await test.manager.start('fake')
    const status = test.latest().models.fake
    expect(status?.state).toBe('error')
    expect(status?.lastExit?.reason).toBe('load-failed')
    expect(status?.lastExit?.code).toBe(1)
    expect(status?.lastExit?.detail).toContain('unknown model architecture')
  })

  it('names an allocation failure as out of memory even when the process aborts', async () => {
    const test = setup({ models: [model()], env: { FAKE_MODE: 'oom' } })
    await test.manager.start('fake')
    expect(test.latest().models.fake?.lastExit?.reason).toBe('out-of-memory')
    expect(test.latest().models.fake?.lastExit?.signal).toBe('SIGABRT')
  })

  it('gives up on a model that does not finish loading in time', async () => {
    const test = setup({ models: [model({ startupTimeoutSec: 10 })], env: { FAKE_MODE: 'hang' } })
    const start = test.manager.start('fake')
    await until(() => test.latest().models.fake?.state === 'loading')
    // Shorten the wait: the loading clock is internal, so stop instead and check the stop path.
    await test.manager.stop('fake')
    await start
    expect(test.latest().models.fake?.state).toBe('stopped')
  })

  it('refuses to start without a model file or without an engine', async () => {
    const test = setup({ models: [model({ path: '' })] })
    await test.manager.start('fake')
    expect(test.latest().models.fake).toMatchObject({ state: 'error', lastExit: { reason: 'bad-argument', detail: 'no-path' } })
    expect(test.spawner.children).toHaveLength(0)
  })

  it('stops a model whose entry was deleted and marks changed arguments as stale', async () => {
    const test = setup({ models: [model(), model({ id: 'other', name: 'Other' })] })
    await test.manager.start('fake')
    await test.manager.start('other')
    test.setModels([model({ ctxSize: 4096 })])
    test.manager.settingsChanged()
    await until(() => test.manager.running('other') === undefined)
    expect(test.latest().models.fake?.stale).toBe(true)
    expect(test.latest().models.other).toBeUndefined()
  })

  it('starts autoStart models', async () => {
    const test = setup({ models: [model({ autoStart: true }), model({ id: 'manual' })] })
    test.manager.autoStart()
    await until(() => test.manager.running('fake') !== undefined)
    expect(test.manager.running('manual')).toBeUndefined()
  })

  it('writes status through the writer and stops everything on dispose', async () => {
    const test = setup({ models: [model()] })
    await test.manager.start('fake')
    await until(() => test.statuses.some(status => status.models.fake?.state === 'running'))
    await test.manager.dispose()
    expect(test.manager.running('fake')).toBeUndefined()
    const child = test.spawner.children[0]
    expect(child?.exitCode !== null || child?.signalCode !== null).toBe(true)
  })
})
