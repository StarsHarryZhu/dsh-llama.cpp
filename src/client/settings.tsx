/**
 * The plugin's settings page on the Plugins screen.
 *
 * Edits the `dsh-llama-cpp` row through the host's settings form: the global
 * paths and the model list save themselves 600 ms after the last edit; the
 * start, stop and restart buttons write a `request` the host acts on once; the
 * host's `status` field keeps each model's badge, progress and exit report live.
 * @module dsh-llama-cpp/client/settings
 */

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  CACHE_TYPES,
  LOAD_MODES,
  MODEL_DEFAULTS,
  modelProblem,
  readGlobals,
  readModels,
  slugify,
  validModelId,
  type GlobalSettings,
  type ModelRequest,
  type ModelSettings,
} from '../shared/settings.ts'
import { readStatus, type ModelState, type ModelStatus, type PluginStatus } from '../shared/status.ts'
import type { ConfigFormLike, ConfigViewProps, PathOp, Translate } from './host.ts'
import { fallbackT } from './locales.ts'

/** The fields the page edits. */
export interface Values {
  readonly globals: GlobalSettings
  readonly models: readonly ModelSettings[]
}

/**
 * Read form values with defaults.
 * @param value - the form's stored section.
 * @returns complete values.
 */
export function readValues(value: Record<string, unknown> | undefined): Values {
  return { globals: readGlobals(value ?? {}), models: readModels(value?.models) }
}

/**
 * The edits that turn the stored values into the draft.
 * @param stored - the saved values.
 * @param draft - the edited values.
 * @returns one `set` per changed field.
 */
export function changes(stored: Values, draft: Values): PathOp[] {
  const ops: PathOp[] = []
  for (const key of ['enginePath', 'modelsDir', 'logsDir'] as const) {
    if (draft.globals[key] !== stored.globals[key]) ops.push({ op: 'set', path: [key], value: draft.globals[key] })
  }
  if (JSON.stringify(draft.models) !== JSON.stringify(stored.models)) {
    ops.push({ op: 'set', path: ['models'], value: draft.models.map(model => ({ ...model })) })
  }
  return ops
}

/**
 * A model id not used by any of the models.
 * @param base - preferred id.
 * @param models - existing models.
 * @returns `base`, or `base-2`, `base-3`, …
 */
export function uniqueId(base: string, models: readonly ModelSettings[]): string {
  const used = new Set(models.map(model => model.id))
  const root = slugify(base)
  if (!used.has(root)) return root
  for (let n = 2; ; n++) {
    const candidate = `${root.slice(0, 60)}-${n}`
    if (!used.has(candidate)) return candidate
  }
}

/** Unique enough for a request nonce. */
function nonce(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

const ACTIVE: readonly ModelState[] = ['starting', 'downloading', 'loading', 'running', 'stopping']

/**
 * Build the settings component over the form.
 * @param form - the `dsh-llama-cpp` settings form.
 * @returns the `plugins.bundle.config` entry.
 */
export function createSettings(form: ConfigFormLike) {
  // The host form is a class instance: keep its methods bound.
  const subscribe = (listener: () => void) => form.subscribe(listener)
  const getSnapshot = () => form.getSnapshot()
  return function LlamaCppSettings(props: ConfigViewProps): ReactNode {
    const t = props.t ?? fallbackT
    const snapshot = useSyncExternalStore(subscribe, getSnapshot)
    const stored = readValues(snapshot.value)
    const status = readStatus(snapshot.value?.status)
    if (props.view === 'summary') {
      const running = Object.values(status.models).filter(model => model.state === 'running').length
      return stored.models.length === 0 ? t('summary.none') : t('summary.some', { count: stored.models.length, running })
    }
    if (snapshot.status !== 'ready') return <p className="dsh-llama-cpp-note">{t('loading')}</p>
    return <SettingsPage form={form} stored={stored} status={status} writable={snapshot.writable !== false} t={t} />
  }
}

/**
 * The same settings as a block at the bottom of DSH's Settings → Models page
 * (`settings.models.footer`): a title and a line of context over the page.
 * @param form - the plugin's settings form.
 * @returns the block component.
 */
export function createModelsBlock(form: ConfigFormLike) {
  const Settings = createSettings(form)
  return function LlamaCppModelsBlock(props: { t?: Translate }): ReactNode {
    const t = props.t ?? fallbackT
    return (
      <section className="dsh-llama-cpp-models-block">
        <h3 className="dsh-llama-cpp-models-block-title">{t('modelsPage.title')}</h3>
        <p className="dsh-llama-cpp-note">{t('modelsPage.intro')}</p>
        <Settings view="page" t={t} />
      </section>
    )
  }
}

type SaveState = 'idle' | 'saving' | 'saved' | 'failed'

/** Draft values over the stored ones, saved 600 ms after the last edit. */
function useAutoSave(form: ConfigFormLike, stored: Values, writable: boolean) {
  const [draft, setDraft] = useState<Values | undefined>(undefined)
  const [state, setState] = useState<SaveState>('idle')
  const latest = useRef({ draft, stored, writable })
  latest.current = { draft, stored, writable }
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const storedKey = JSON.stringify(stored)
  // The draft leaves once the stored values have caught up with it.
  useEffect(() => {
    setDraft(current => current !== undefined && JSON.stringify(current) === storedKey ? undefined : current)
  }, [storedKey])

  const save = (): Promise<void> => {
    clearTimeout(timer.current)
    timer.current = undefined
    const task = async (): Promise<void> => {
      const { draft: pending, stored: current, writable: canWrite } = latest.current
      if (pending === undefined || !canWrite) return
      const ops = changes(current, pending)
      if (ops.length === 0) return
      setState('saving')
      let ok = false
      try { ok = await form.mutate(ops) } catch (_saveFailed) { ok = false }
      setState(ok ? 'saved' : 'failed')
    }
    queue.current = queue.current.then(task, task)
    return queue.current
  }
  useEffect(() => () => { if (timer.current !== undefined) void save() }, [])

  const update = (next: (values: Values) => Values): void => {
    setDraft(current => next(current ?? latest.current.stored))
    setState('idle')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void save() }, 600)
  }
  return { values: draft ?? stored, update, save, state }
}

function SettingsPage(props: { form: ConfigFormLike; stored: Values; status: PluginStatus; writable: boolean; t: Translate }): ReactNode {
  const { t, status, form } = props
  const { values, update, save, state } = useAutoSave(form, props.stored, props.writable)
  const [opened, setOpened] = useState<string | undefined>(undefined)
  const [requestFailed, setRequestFailed] = useState(false)

  const send = async (action: ModelRequest['action'], modelId: string): Promise<void> => {
    await save()
    const request: ModelRequest = { action, modelId, nonce: nonce() }
    let ok = false
    try { ok = await form.mutate([{ op: 'set', path: ['request'], value: request }]) } catch (_requestFailed) { ok = false }
    setRequestFailed(!ok)
  }
  const setModel = (id: string, patch: Partial<ModelSettings>): void => {
    update(current => ({ ...current, models: current.models.map(model => model.id === id ? { ...model, ...patch } : model) }))
    if (patch.id !== undefined && opened === id) setOpened(patch.id)
  }
  const addModel = (): void => {
    const id = uniqueId('model', values.models)
    update(current => ({ ...current, models: [...current.models, { ...MODEL_DEFAULTS, id, name: '' }] }))
    setOpened(id)
  }
  const removeModel = (id: string): void => {
    update(current => ({ ...current, models: current.models.filter(model => model.id !== id) }))
  }

  return (
    <div className="dsh-llama-cpp-settings">
      <EngineSection status={status} values={values} t={t}
        onGlobals={patch => { update(current => ({ ...current, globals: { ...current.globals, ...patch } })) }} />
      <section className="dsh-llama-cpp-section">
        <div className="dsh-llama-cpp-row">
          <h3>{t('models.title')}</h3>
          <button type="button" className="dsh-llama-cpp-button" data-primary="" disabled={!props.writable} onClick={addModel}>{t('models.add')}</button>
        </div>
        <p className="dsh-llama-cpp-note">{t('models.hint')}</p>
        {values.models.length === 0 ? <p className="dsh-llama-cpp-note">{t('models.empty')}</p> : null}
        <ul className="dsh-llama-cpp-models">
          {/* Index keys: editing a model's id must not remount its card (and drop input focus). */}
          {values.models.map((model, index) => (
            <ModelCard key={index} model={model} models={values.models} status={status.models[model.id]} logsDir={status.logsDir}
              engineFound={status.engine?.found === true} writable={props.writable} open={opened === model.id} t={t}
              onChange={patch => { setModel(model.id, patch) }}
              onRemove={() => { removeModel(model.id) }}
              onRequest={(action) => { void send(action, model.id) }} />
          ))}
        </ul>
      </section>
      <div className="dsh-llama-cpp-row">
        {!props.writable ? <span className="dsh-llama-cpp-error">{t('readonly')}</span> : null}
        {state === 'saving' ? <span className="dsh-llama-cpp-note">{t('saving')}</span> : null}
        {state === 'saved' ? <span className="dsh-llama-cpp-note">{t('saved')}</span> : null}
        {state === 'failed' ? <span className="dsh-llama-cpp-error">{t('saveFailed')}</span> : null}
        {requestFailed ? <span className="dsh-llama-cpp-error">{t('requestFailed')}</span> : null}
      </div>
    </div>
  )
}

function EngineSection(props: { status: PluginStatus; values: Values; t: Translate; onGlobals: (patch: Partial<GlobalSettings>) => void }): ReactNode {
  const { t, status } = props
  const engine = status.engine
  return (
    <section className="dsh-llama-cpp-section">
      <h3>{t('engine.title')}</h3>
      {engine === undefined ? <p className="dsh-llama-cpp-note">{t('engine.unknown')}</p>
        : engine.found ? (
          <p className="dsh-llama-cpp-note">
            {engine.bundled ? t('engine.bundled', { tag: engine.tag ?? '?', version: engine.version ?? '' }) : t('engine.custom')}
            {engine.bundled && engine.https === false ? ` · ${t('engine.noHttps')}` : ''}
            <br /><code>{engine.path}</code>
          </p>
        ) : (
          <div className="dsh-llama-cpp-alert">
            <strong>{engine.bundled ? t('engine.notBuilt') : t('engine.missing')}</strong>
            <code>{engine.path}</code>
            {engine.bundled ? <><span>{t('engine.buildHint')}</span><pre>{'node scripts/engine.mjs sync --from <llama.cpp checkout>\nnode scripts/engine.mjs build'}</pre></> : null}
          </div>
        )}
      <details className="dsh-llama-cpp-group">
        <summary>{t('engine.advanced')}</summary>
        <TextField label={t('engine.path')} hint={t('engine.path.hint')} value={props.values.globals.enginePath} onChange={value => { props.onGlobals({ enginePath: value }) }} />
        <TextField label={t('engine.modelsDir')} hint={t('engine.modelsDir.hint')} value={props.values.globals.modelsDir} onChange={value => { props.onGlobals({ modelsDir: value }) }} />
        <TextField label={t('engine.logsDir')} hint={t('engine.logsDir.hint', { dir: status.logsDir ?? '' })} value={props.values.globals.logsDir} onChange={value => { props.onGlobals({ logsDir: value }) }} />
      </details>
    </section>
  )
}

function ModelCard(props: {
  model: ModelSettings
  models: readonly ModelSettings[]
  status: ModelStatus | undefined
  logsDir: string | undefined
  engineFound: boolean
  writable: boolean
  open: boolean
  t: Translate
  onChange: (patch: Partial<ModelSettings>) => void
  onRemove: () => void
  onRequest: (action: ModelRequest['action']) => void
}): ReactNode {
  const { model, t, onChange } = props
  const state: ModelState = props.status?.state ?? 'stopped'
  const active = ACTIVE.includes(state)
  const problem = modelProblem(model)
  const [idDraft, setIdDraft] = useState(model.id)
  useEffect(() => { setIdDraft(model.id) }, [model.id])
  const idTaken = idDraft !== model.id && props.models.some(entry => entry.id === idDraft)
  const idInvalid = !validModelId(idDraft) || idTaken
  const runtime = props.status?.runtime
  const exit = props.status?.lastExit
  const showExit = exit !== undefined && (state === 'exited' || state === 'error' || active)

  return (
    <li className="dsh-llama-cpp-model" data-state={state}>
      <div className="dsh-llama-cpp-model-head">
        <span className="dsh-llama-cpp-model-name">{model.name || model.id}</span>
        <code>{model.id}</code>
        <span className="dsh-llama-cpp-badge" data-state={state}>{t(`state.${state}`)}</span>
        <span className="dsh-llama-cpp-spacer" />
        {state === 'running' ? (
          <>
            <button type="button" className="dsh-llama-cpp-button" disabled={!props.writable} onClick={() => { props.onRequest('restart') }}>{t('action.restart')}</button>
            <button type="button" className="dsh-llama-cpp-button" data-primary="" disabled={!props.writable} onClick={() => { props.onRequest('stop') }}>{t('action.stop')}</button>
          </>
        ) : active ? (
          <button type="button" className="dsh-llama-cpp-button" disabled={!props.writable || state === 'stopping'} onClick={() => { props.onRequest('stop') }}>{t('action.cancel')}</button>
        ) : (
          <button type="button" className="dsh-llama-cpp-button" data-primary="" disabled={!props.writable || problem !== undefined || !props.engineFound}
            title={problem !== undefined ? t(`problem.${problem}`) : !props.engineFound ? t('engine.notBuilt') : undefined}
            onClick={() => { props.onRequest('start') }}>{t('action.start')}</button>
        )}
      </div>

      {state === 'running' && runtime !== undefined ? (
        <p className="dsh-llama-cpp-note">
          {t('running.facts', { ctx: runtime.ctxPerSlot.toLocaleString(), slots: runtime.slots, port: props.status?.port ?? '' })}
          {runtime.vision ? ` · ${t('running.vision')}` : ''}
          {runtime.reasoningLevels.length > 0 ? ` · ${t('running.levels', { levels: runtime.reasoningLevels.join(' / ') })}` : runtime.thinking ? ` · ${t('running.thinking')}` : ''}
        </p>
      ) : null}
      {active && state !== 'running' ? (
        <div className="dsh-llama-cpp-progress">
          <span className="dsh-llama-cpp-spinner" aria-hidden="true" />
          <span className="dsh-llama-cpp-note">{props.status?.activity || t(`state.${state}.hint`)}</span>
        </div>
      ) : null}
      {props.status?.stale === true ? <p className="dsh-llama-cpp-warn">{t('stale')}</p> : null}
      {showExit && exit !== undefined ? (
        <div className="dsh-llama-cpp-alert">
          <strong>{state === 'error' ? t('exit.failed') : t('exit.exited')}{t(`reason.${exit.reason}`)}</strong>
          <span>{t(`advice.${exit.reason}`)}</span>
          {exit.signal !== null || exit.code !== null ? <span className="dsh-llama-cpp-note">{exit.signal !== null ? t('exit.signal', { signal: exit.signal }) : t('exit.code', { code: exit.code })}</span> : null}
          {exit.detail !== '' ? <code>{exit.detail}</code> : null}
          {exit.logTail.length > 0 ? (
            <details onToggle={(event) => {
              // Open at the newest lines, where the cause usually is.
              const pre = event.currentTarget.querySelector('pre')
              if (pre !== null) pre.scrollTop = pre.scrollHeight
            }}>
              <summary>{t('exit.log')}</summary>
              <pre>{exit.logTail.join('\n')}</pre>
              {props.logsDir !== undefined ? <span className="dsh-llama-cpp-note">{t('exit.logFile', { file: `${props.logsDir}/${model.id}.log` })}</span> : null}
            </details>
          ) : null}
        </div>
      ) : null}

      <details className="dsh-llama-cpp-group" open={props.open || undefined}>
        <summary>{t('group.basic')}</summary>
        <TextField label={t('field.name')} value={model.name} onChange={value => { onChange({ name: value }) }} />
        <label className="dsh-llama-cpp-field">
          <span>{t('field.id')}</span>
          <input value={idDraft} disabled={active} onChange={(event) => {
            const next = event.target.value.trim()
            setIdDraft(next)
            if (validModelId(next) && !props.models.some(entry => entry.id === next && entry.id !== model.id)) onChange({ id: next })
          }} />
          <small className={idInvalid ? 'dsh-llama-cpp-error' : 'dsh-llama-cpp-note'}>{idTaken ? t('field.id.taken') : t('field.id.hint')}</small>
        </label>
        <SelectField label={t('field.source')} value={model.source} options={[['file', t('field.source.file')], ['hf', t('field.source.hf')]]}
          onChange={value => { onChange({ source: value as ModelSettings['source'] }) }} />
        {model.source === 'file' ? (
          <>
            <TextField label={t('field.path')} hint={t('field.path.hint')} value={model.path} placeholder="/path/to/model.gguf"
              onChange={(value) => { onChange({ path: value, ...model.name === '' ? { name: value.split('/').pop()?.replace(/\.gguf$/u, '').replace(/-0+1-of-\d+$/u, '') ?? '' } : {} }) }} />
            <TextField label={t('field.mmproj')} hint={t('field.mmproj.hint')} value={model.mmproj} placeholder="/path/to/mmproj.gguf" onChange={value => { onChange({ mmproj: value }) }} />
          </>
        ) : (
          <>
            <TextField label={t('field.repo')} hint={t('field.repo.hint')} value={model.repo} placeholder="ggml-org/gemma-3-4b-it-GGUF:Q4_K_M"
              onChange={(value) => { onChange({ repo: value, ...model.name === '' ? { name: value.split('/').pop() ?? '' } : {} }) }} />
            <CheckField label={t('field.mmprojAuto')} value={model.mmprojAuto} onChange={value => { onChange({ mmprojAuto: value }) }} />
            <CheckField label={t('field.offline')} value={model.offline} onChange={value => { onChange({ offline: value }) }} />
          </>
        )}
        <CheckField label={t('field.autoStart')} value={model.autoStart} onChange={value => { onChange({ autoStart: value }) }} />
      </details>

      <details className="dsh-llama-cpp-group">
        <summary>{t('group.memory')}</summary>
        <NumberField label={t('field.ctxSize')} hint={t('field.ctxSize.hint')} value={model.ctxSize} min={0} onChange={value => { onChange({ ctxSize: value ?? 0 }) }} />
        <TextField label={t('field.gpuLayers')} hint={t('field.gpuLayers.hint')} value={model.gpuLayers} onChange={value => { onChange({ gpuLayers: value }) }} />
        <CheckField label={t('field.fit')} hint={t('field.fit.hint')} value={model.fit} onChange={value => { onChange({ fit: value }) }} />
        <SelectField label={t('field.flashAttn')} value={model.flashAttn} options={[['auto', 'auto'], ['on', 'on'], ['off', 'off']]}
          onChange={value => { onChange({ flashAttn: value as ModelSettings['flashAttn'] }) }} />
        <SelectField label={t('field.cacheTypeK')} hint={t('field.cacheType.hint')} value={model.cacheTypeK} options={CACHE_TYPES.map(type => [type, type])} onChange={value => { onChange({ cacheTypeK: value }) }} />
        <SelectField label={t('field.cacheTypeV')} value={model.cacheTypeV} options={CACHE_TYPES.map(type => [type, type])} onChange={value => { onChange({ cacheTypeV: value }) }} />
        <SelectField label={t('field.loadMode')} value={model.loadMode} options={LOAD_MODES.map(mode => [mode, mode])} onChange={value => { onChange({ loadMode: value }) }} />
        <NumberField label={t('field.parallel')} hint={t('field.parallel.hint')} value={model.parallel} min={-1} onChange={value => { onChange({ parallel: value ?? 1 }) }} />
        <NumberField label={t('field.batchSize')} hint={t('field.zeroDefault')} value={model.batchSize} min={0} onChange={value => { onChange({ batchSize: value ?? 0 }) }} />
        <NumberField label={t('field.ubatchSize')} hint={t('field.zeroDefault')} value={model.ubatchSize} min={0} onChange={value => { onChange({ ubatchSize: value ?? 0 }) }} />
        <NumberField label={t('field.threads')} hint={t('field.threads.hint')} value={model.threads} min={-1} onChange={value => { onChange({ threads: value ?? -1 }) }} />
      </details>

      <details className="dsh-llama-cpp-group">
        <summary>{t('group.sampling')}</summary>
        <p className="dsh-llama-cpp-note">{t('group.sampling.hint')}</p>
        <NumberField label={t('field.temp')} value={model.temp} step={0.05} optional onChange={value => { onChange({ temp: value }) }} />
        <NumberField label={t('field.topP')} value={model.topP} step={0.01} optional onChange={value => { onChange({ topP: value }) }} />
        <NumberField label={t('field.topK')} value={model.topK} optional onChange={value => { onChange({ topK: value }) }} />
        <NumberField label={t('field.minP')} value={model.minP} step={0.01} optional onChange={value => { onChange({ minP: value }) }} />
        <NumberField label={t('field.repeatPenalty')} value={model.repeatPenalty} step={0.01} optional onChange={value => { onChange({ repeatPenalty: value }) }} />
        <NumberField label={t('field.presencePenalty')} value={model.presencePenalty} step={0.1} optional onChange={value => { onChange({ presencePenalty: value }) }} />
        <NumberField label={t('field.seed')} value={model.seed} optional onChange={value => { onChange({ seed: value }) }} />
        <NumberField label={t('field.maxOutputTokens')} hint={t('field.maxOutputTokens.hint')} value={model.maxOutputTokens} min={1} onChange={value => { onChange({ maxOutputTokens: value ?? MODEL_DEFAULTS.maxOutputTokens }) }} />
      </details>

      <details className="dsh-llama-cpp-group">
        <summary>{t('group.template')}</summary>
        <SelectField label={t('field.thinkingControl')} hint={t('field.thinkingControl.hint')} value={model.thinkingControl}
          options={[['auto', t('thinking.auto')], ['toggle', t('thinking.toggle')], ['levels', t('thinking.levels')], ['none', t('thinking.none')]]}
          onChange={value => { onChange({ thinkingControl: value as ModelSettings['thinkingControl'] }) }} />
        <SelectField label={t('field.reasoning')} value={model.reasoning} options={[['auto', 'auto'], ['on', 'on'], ['off', 'off']]}
          onChange={value => { onChange({ reasoning: value as ModelSettings['reasoning'] }) }} />
        <NumberField label={t('field.reasoningBudget')} hint={t('field.reasoningBudget.hint')} value={model.reasoningBudget} min={-1} onChange={value => { onChange({ reasoningBudget: value ?? -1 }) }} />
        <SelectField label={t('field.reasoningFormat')} value={model.reasoningFormat} options={[['auto', 'auto'], ['deepseek', 'deepseek'], ['deepseek-legacy', 'deepseek-legacy'], ['none', 'none']]}
          onChange={value => { onChange({ reasoningFormat: value as ModelSettings['reasoningFormat'] }) }} />
        <CheckField label={t('field.jinja')} value={model.jinja} onChange={value => { onChange({ jinja: value }) }} />
        <TextField label={t('field.chatTemplate')} hint={t('field.chatTemplate.hint')} value={model.chatTemplate} onChange={value => { onChange({ chatTemplate: value }) }} />
        <TextField label={t('field.chatTemplateFile')} value={model.chatTemplateFile} onChange={value => { onChange({ chatTemplateFile: value }) }} />
      </details>

      <details className="dsh-llama-cpp-group">
        <summary>{t('group.other')}</summary>
        <TextField label={t('field.extraArgs')} hint={t('field.extraArgs.hint')} value={model.extraArgs} placeholder="--mlock --n-cpu-moe 8" onChange={value => { onChange({ extraArgs: value }) }} />
        <NumberField label={t('field.startupTimeoutSec')} hint={t('field.startupTimeoutSec.hint')} value={model.startupTimeoutSec} min={10} onChange={value => { onChange({ startupTimeoutSec: value ?? MODEL_DEFAULTS.startupTimeoutSec }) }} />
        <button type="button" className="dsh-llama-cpp-button dsh-llama-cpp-danger" disabled={!props.writable || active} onClick={props.onRemove}>{t('action.remove')}</button>
      </details>
    </li>
  )
}

function TextField(props: { label: string; hint?: string; value: string; placeholder?: string; onChange: (value: string) => void }): ReactNode {
  return (
    <label className="dsh-llama-cpp-field">
      <span>{props.label}</span>
      <input value={props.value} placeholder={props.placeholder} spellCheck={false} onChange={(event) => { props.onChange(event.target.value) }} />
      {props.hint !== undefined ? <small className="dsh-llama-cpp-note">{props.hint}</small> : null}
    </label>
  )
}

/** A number input; with `optional`, an empty box stores `null` (llama.cpp's default). */
function NumberField(props: { label: string; hint?: string; value: number | null; min?: number; step?: number; optional?: boolean; onChange: (value: number | null) => void }): ReactNode {
  const [text, setText] = useState(props.value === null ? '' : String(props.value))
  useEffect(() => {
    setText(current => (current.trim() === '' ? null : Number(current)) === props.value ? current : props.value === null ? '' : String(props.value))
  }, [props.value])
  return (
    <label className="dsh-llama-cpp-field">
      <span>{props.label}</span>
      <input type="number" value={text} min={props.min} step={props.step ?? 1} placeholder={props.optional === true ? 'default' : undefined}
        onChange={(event) => {
          const next = event.target.value
          setText(next)
          if (next.trim() === '') { if (props.optional === true) props.onChange(null); return }
          const value = Number(next)
          if (Number.isFinite(value) && (props.min === undefined || value >= props.min)) props.onChange(value)
        }} />
      {props.hint !== undefined ? <small className="dsh-llama-cpp-note">{props.hint}</small> : null}
    </label>
  )
}

function SelectField(props: { label: string; hint?: string; value: string; options: readonly (readonly [string, string])[]; onChange: (value: string) => void }): ReactNode {
  return (
    <label className="dsh-llama-cpp-field">
      <span>{props.label}</span>
      <select value={props.value} onChange={(event) => { props.onChange(event.target.value) }}>
        {props.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {props.hint !== undefined ? <small className="dsh-llama-cpp-note">{props.hint}</small> : null}
    </label>
  )
}

function CheckField(props: { label: string; hint?: string; value: boolean; onChange: (value: boolean) => void }): ReactNode {
  return (
    <label className="dsh-llama-cpp-check">
      <input type="checkbox" checked={props.value} onChange={(event) => { props.onChange(event.target.checked) }} />
      <span>{props.label}</span>
      {props.hint !== undefined ? <small className="dsh-llama-cpp-note">{props.hint}</small> : null}
    </label>
  )
}
