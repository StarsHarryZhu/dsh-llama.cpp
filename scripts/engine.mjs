#!/usr/bin/env node
/**
 * Builds the plugin's own llama.cpp engine: a statically linked `llama-server`
 * compiled from the upstream commit pinned in `engine/engine.lock.json`.
 *
 *   node scripts/engine.mjs sync --from <llama.cpp checkout> [--update-lock] [--allow-dirty]
 *   node scripts/engine.mjs sync                 # downloads the pinned commit from GitHub
 *   node scripts/engine.mjs build [--jobs N] [-- <extra cmake args>]
 *   node scripts/engine.mjs status
 *
 * Layout (everything except the lock file is git-ignored):
 *   engine/llama.cpp/                    source copy (tracked upstream files only, no models)
 *   engine/build/<platform>-<arch>/      cmake build tree
 *   engine/bin/<platform>-<arch>/        llama-server + engine.json, read by the host (src/host/engine.ts)
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENGINE = path.join(ROOT, 'engine')
const LOCK_PATH = path.join(ENGINE, 'engine.lock.json')
const SOURCE = path.join(ENGINE, 'llama.cpp')
const SOURCE_STAMP = path.join(SOURCE, '.dsh-source.json')
const PLATFORM = `${process.platform}-${process.arch}`
const BUILD = path.join(ENGINE, 'build', PLATFORM)
const BIN = path.join(ENGINE, 'bin', PLATFORM)
const EXE = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'

function fail(message) {
  console.error(`engine: ${message}`)
  process.exit(1)
}

function readLock() {
  return JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'))
}

function writeLock(lock) {
  fs.writeFileSync(LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`)
}

/** Run a command and return trimmed stdout; throws with stderr on a non-zero exit. */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`)
  return (result.stdout ?? '').trim()
}

function parseArgs(argv) {
  const options = { extra: [] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') { options.extra = argv.slice(i + 1); break }
    if (arg === '--from') options.from = argv[++i]
    else if (arg === '--jobs') options.jobs = Number(argv[++i])
    else if (arg === '--update-lock') options.updateLock = true
    else if (arg === '--allow-dirty') options.allowDirty = true
    else fail(`unknown option ${arg}`)
  }
  return options
}

function excluded(file, prefixes) {
  return prefixes.some(prefix => file === prefix.replace(/\/$/, '') || file.startsWith(prefix))
}

function syncFromCheckout(lock, from, options) {
  const checkout = path.resolve(from.replace(/^~(?=$|\/)/, os.homedir()))
  const head = run('git', ['-C', checkout, 'rev-parse', 'HEAD'])
  if (head !== lock.commit) {
    if (!options.updateLock) fail(`checkout is at ${head}, the lock pins ${lock.commit}; pass --update-lock to move the pin`)
    let tag = ''
    try { tag = run('git', ['-C', checkout, 'describe', '--tags', '--exact-match', '--match', 'b[0-9]*', 'HEAD']) } catch { tag = '' }
    const buildNumber = /^b(\d+)$/.test(tag) ? Number(tag.slice(1)) : Number(run('git', ['-C', checkout, 'rev-list', '--count', 'HEAD']))
    lock.commit = head
    lock.tag = tag || `untagged-${head.slice(0, 9)}`
    lock.buildNumber = buildNumber
    writeLock(lock)
    console.log(`engine: lock moved to ${lock.tag} (${head})`)
  }
  const dirty = run('git', ['-C', checkout, 'status', '--porcelain', '--untracked-files=no'])
  if (dirty && !options.allowDirty) fail(`checkout has modified tracked files; commit or stash them, or pass --allow-dirty\n${dirty}`)
  const files = run('git', ['-C', checkout, 'ls-files', '-z']).split('\0').filter(Boolean)
  fs.rmSync(SOURCE, { recursive: true, force: true })
  let copied = 0
  for (const file of files) {
    if (excluded(file, lock.exclude)) continue
    const from = path.join(checkout, file)
    if (!fs.existsSync(from)) continue
    const to = path.join(SOURCE, file)
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(from, to)
    fs.chmodSync(to, fs.statSync(from).mode)
    copied++
  }
  return { origin: 'checkout', path: checkout, files: copied, dirty: Boolean(dirty) }
}

async function syncFromGithub(lock) {
  const url = `https://codeload.github.com/ggml-org/llama.cpp/tar.gz/${lock.commit}`
  console.log(`engine: downloading ${url}`)
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) fail(`download failed: HTTP ${response.status}`)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-llama-cpp-src-'))
  try {
    const archive = path.join(tmp, 'source.tar.gz')
    fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()))
    const unpacked = path.join(tmp, 'unpacked')
    fs.mkdirSync(unpacked)
    run('tar', ['-xzf', archive, '-C', unpacked])
    const [top] = fs.readdirSync(unpacked)
    if (!top) fail('downloaded archive is empty')
    fs.rmSync(SOURCE, { recursive: true, force: true })
    fs.mkdirSync(SOURCE, { recursive: true })
    for (const entry of fs.readdirSync(path.join(unpacked, top))) {
      if (excluded(`${entry}/`, lock.exclude) || excluded(entry, lock.exclude)) continue
      fs.cpSync(path.join(unpacked, top, entry), path.join(SOURCE, entry), { recursive: true })
    }
    return { origin: 'github', url }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

async function sync(options) {
  const lock = readLock()
  const origin = options.from ? syncFromCheckout(lock, options.from, options) : await syncFromGithub(lock)
  fs.writeFileSync(SOURCE_STAMP, `${JSON.stringify({ commit: lock.commit, tag: lock.tag, ...origin, syncedAt: new Date().toISOString() }, null, 2)}\n`)
  console.log(`engine: source for ${lock.tag} is in ${path.relative(ROOT, SOURCE)}`)
}

/** Static OpenSSL keeps HTTPS (Hugging Face downloads) without a runtime dependency on Homebrew. */
function staticOpenSslArgs() {
  if (process.platform === 'darwin') {
    let prefix = ''
    try { prefix = run('brew', ['--prefix', 'openssl@3']) } catch { return undefined }
    if (!fs.existsSync(path.join(prefix, 'lib', 'libssl.a'))) return undefined
    return ['-DLLAMA_OPENSSL=ON', '-DOPENSSL_USE_STATIC_LIBS=ON', `-DOPENSSL_ROOT_DIR=${prefix}`]
  }
  if (process.platform === 'linux') return ['-DLLAMA_OPENSSL=ON', '-DOPENSSL_USE_STATIC_LIBS=ON']
  return undefined
}

function configure(args) {
  const result = spawnSync('cmake', ['-S', SOURCE, '-B', BUILD, ...args], { stdio: 'inherit' })
  return result.status === 0
}

/** Libraries the binary loads at run time that are not part of the operating system. */
function foreignLibraries(exe) {
  if (process.platform === 'darwin') {
    return run('otool', ['-L', exe]).split('\n').slice(1)
      .map(line => line.trim().split(' (')[0])
      .filter(lib => lib && !lib.startsWith('/usr/lib/') && !lib.startsWith('/System/'))
  }
  if (process.platform === 'linux') {
    return run('ldd', [exe]).split('\n').map(line => line.trim())
      .filter(line => line.includes('=>') && !/\/(lib|lib64|usr\/lib)(\/|64\/)/.test(line))
  }
  return []
}

function build(options) {
  const lock = readLock()
  if (!fs.existsSync(SOURCE_STAMP)) fail('no source yet; run `node scripts/engine.mjs sync --from <checkout>` first')
  const stamp = JSON.parse(fs.readFileSync(SOURCE_STAMP, 'utf8'))
  if (stamp.commit !== lock.commit) fail(`source is ${stamp.commit} but the lock pins ${lock.commit}; run sync again`)
  if (spawnSync('cmake', ['--version'], { stdio: 'ignore' }).status !== 0) fail('cmake not found (macOS: `brew install cmake` and Xcode command line tools)')

  const common = [
    ...lock.cmakeArgs,
    ...(lock.platformCmakeArgs?.[process.platform] ?? []),
    `-DLLAMA_BUILD_NUMBER=${lock.buildNumber}`,
    `-DLLAMA_BUILD_COMMIT=${lock.commit.slice(0, 9)}`,
    ...options.extra,
  ]
  let https = false
  const ssl = staticOpenSslArgs()
  if (ssl && configure([...common, ...ssl])) {
    https = true
  } else {
    if (ssl) console.warn('engine: static OpenSSL configure failed; building without HTTPS (Hugging Face sources will be unavailable)')
    fs.rmSync(BUILD, { recursive: true, force: true })
    if (!configure([...common, '-DLLAMA_OPENSSL=OFF'])) fail('cmake configure failed')
  }

  const jobs = options.jobs > 0 ? options.jobs : os.availableParallelism()
  const built = spawnSync('cmake', ['--build', BUILD, '--config', 'Release', '--target', 'llama-server', '-j', String(jobs)], { stdio: 'inherit' })
  if (built.status !== 0) fail('cmake build failed')

  const output = [path.join(BUILD, 'bin', EXE), path.join(BUILD, 'bin', 'Release', EXE)].find(file => fs.existsSync(file))
  if (!output) fail(`build finished but ${EXE} was not found under ${BUILD}/bin`)
  fs.rmSync(BIN, { recursive: true, force: true })
  fs.mkdirSync(BIN, { recursive: true })
  const exe = path.join(BIN, EXE)
  fs.copyFileSync(output, exe)
  fs.chmodSync(exe, 0o755)

  const foreign = foreignLibraries(exe)
  if (foreign.length > 0) fail(`engine links libraries outside the operating system:\n  ${foreign.join('\n  ')}`)

  const versionRun = spawnSync(exe, ['--version'], { encoding: 'utf8' })
  const version = `${versionRun.stdout ?? ''}${versionRun.stderr ?? ''}`.split('\n').map(line => line.trim()).filter(Boolean)
  const info = {
    tag: lock.tag,
    commit: lock.commit,
    buildNumber: lock.buildNumber,
    version: version.find(line => line.startsWith('version:')) ?? version[0] ?? 'unknown',
    builtWith: version.find(line => line.startsWith('built with')) ?? '',
    https,
    platform: PLATFORM,
    cmakeArgs: common,
    builtAt: new Date().toISOString(),
  }
  fs.writeFileSync(path.join(BIN, 'engine.json'), `${JSON.stringify(info, null, 2)}\n`)
  console.log(`engine: built ${path.relative(ROOT, exe)} (${info.version}, https ${https ? 'on' : 'off'})`)
}

function status() {
  const info = path.join(BIN, 'engine.json')
  const exe = path.join(BIN, EXE)
  if (!fs.existsSync(exe)) {
    console.log(`engine: not built for ${PLATFORM}`)
    process.exitCode = 1
    return
  }
  console.log(fs.existsSync(info) ? fs.readFileSync(info, 'utf8').trim() : '(no engine.json)')
  const version = spawnSync(exe, ['--version'], { encoding: 'utf8' })
  console.log(`${version.stdout ?? ''}${version.stderr ?? ''}`.trim())
}

const [command, ...rest] = process.argv.slice(2)
const options = parseArgs(rest)
if (command === 'sync') await sync(options)
else if (command === 'build') build(options)
else if (command === 'status') status()
else fail('usage: node scripts/engine.mjs <sync|build|status> [options]')
