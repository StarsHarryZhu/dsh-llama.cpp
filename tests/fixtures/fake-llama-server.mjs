#!/usr/bin/env node
/**
 * A stand-in for llama-server in tests: same command line, log lines, health
 * protocol, `/props` and streamed `/v1/chat/completions`, no model.
 *
 * FAKE_MODE selects the behavior:
 *   ok          load for FAKE_LOAD_MS (default 200), then serve
 *   fail-load   print a load error and exit 1
 *   oom         print an allocation failure and abort
 *   hang        never finish loading
 * A chat message containing "CRASH" makes the server kill itself with SIGSEGV
 * after the first streamed chunk; "TOOL" makes it call the first tool.
 */
import { createServer } from 'node:http'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index === -1 ? fallback : args[index + 1]
}
const port = Number(option('--port', '0'))
const apiKey = option('--api-key', process.env.LLAMA_API_KEY ?? '')
const alias = option('--alias', 'fake')
const ctx = Number(option('--ctx-size', '8192'))
const mode = process.env.FAKE_MODE ?? 'ok'
const loadMs = Number(process.env.FAKE_LOAD_MS ?? '200')
const vision = args.includes('--mmproj')
const log = line => process.stderr.write(`${line}\n`)

log(`build: 13041 (56354d960) with AppleClang for Darwin arm64`)
log(`system info: n_threads = 8`)
if (mode === 'fail-load') {
  log(`srv    load_model: loading model '${option('--model', 'x.gguf')}'`)
  log(`llama_model_load: error loading model: unknown model architecture: 'fake'`)
  log(`srv    load_model: failed to load model, '${option('--model', 'x.gguf')}'`)
  process.exit(1)
}
if (mode === 'oom') {
  log(`srv    load_model: loading model '${option('--model', 'x.gguf')}'`)
  log(`ggml_metal_buffer_init: error: failed to allocate buffer, size = 30000.00 MiB`)
  setTimeout(() => process.kill(process.pid, 'SIGABRT'), 50)
}

let loaded = false
const server = createServer((request, response) => {
  const send = (status, body) => { response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }
  if (request.url === '/health') {
    if (!loaded) return send(503, { error: { code: 503, message: 'Loading model', type: 'unavailable_error' } })
    return send(200, { status: 'ok' })
  }
  if (request.headers.authorization !== `Bearer ${apiKey}`) return send(401, { error: { code: 401, message: 'Invalid API Key', type: 'authentication_error' } })
  if (request.url === '/props') {
    return send(200, {
      default_generation_settings: { n_ctx: ctx },
      total_slots: Number(option('--parallel', '1')),
      model_alias: alias,
      model_path: option('--model', '/models/fake.gguf'),
      modalities: { vision, audio: false, video: false },
      chat_template_caps: { supports_tool_calls: true, supports_thinking: process.env.FAKE_LEVELS !== undefined || process.env.FAKE_THINKING === '1', reasoning_effort_levels: process.env.FAKE_LEVELS ? process.env.FAKE_LEVELS.split(',') : [] },
      build_info: 'b13041-56354d960',
    })
  }
  if (request.url === '/v1/chat/completions' && request.method === 'POST') {
    let raw = ''
    request.on('data', chunk => { raw += chunk })
    request.on('end', () => {
      const body = JSON.parse(raw)
      const last = JSON.stringify(body.messages.at(-1))
      if (last.includes('OVERFLOW')) {
        return send(400, { error: { code: 400, message: 'request (9000 tokens) exceeds the available context size (8192 tokens), try increasing it', type: 'exceed_context_size_error' } })
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const event = data => response.write(`data: ${JSON.stringify(data)}\n\n`)
      const choice = (delta, finish = null) => ({ choices: [{ index: 0, delta, finish_reason: finish }], model: alias, object: 'chat.completion.chunk' })
      event(choice({ role: 'assistant', content: null }))
      event(choice({ reasoning_content: 'Thinking about ' }))
      event(choice({ reasoning_content: 'it.' }))
      if (last.includes('CRASH')) {
        setTimeout(() => process.kill(process.pid, 'SIGSEGV'), 30)
        return
      }
      if (last.includes('TOOL') && Array.isArray(body.tools) && body.tools.length > 0) {
        const name = body.tools[0].function.name
        event(choice({ tool_calls: [{ index: 0, id: 'call_fake1', type: 'function', function: { name, arguments: '' } }] }))
        event(choice({ tool_calls: [{ index: 0, function: { arguments: '{"path":' } }] }))
        event(choice({ tool_calls: [{ index: 0, function: { arguments: '"."}' } }] }))
        event(choice({}, 'tool_calls'))
      } else {
        event(choice({ content: 'Hello' }))
        event(choice({ content: ` from ${alias}; request: ${JSON.stringify({ max_tokens: body.max_tokens, kwargs: body.chat_template_kwargs ?? null, effort: body.reasoning_effort ?? null })}` }))
        event(choice({}, 'stop'))
      }
      event({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 12, total_tokens: 132, prompt_tokens_details: { cached_tokens: 100 } } })
      response.end('data: [DONE]\n\n')
    })
    return
  }
  send(404, { error: { code: 404, message: 'not found' } })
})

server.listen(port, '127.0.0.1', () => {
  log(`main: HTTP server is listening, hostname: 127.0.0.1, port: ${port}`)
  log(`srv    load_model: loading model '${option('--model', option('--hf-repo', 'x.gguf'))}'`)
  if (mode === 'hang' || mode === 'oom') return
  setTimeout(() => {
    loaded = true
    log('srv          init: model loaded')
    log('main: server is listening on http://127.0.0.1:' + port)
  }, loadMs)
})
process.on('SIGTERM', () => { server.close(); process.exit(0) })
