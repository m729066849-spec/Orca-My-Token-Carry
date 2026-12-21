import { appendFileSync, copyFileSync, mkdirSync, statSync, truncateSync } from 'node:fs'
import { dirname } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

export const HUB_LOG_MAX_BYTES = 256 * 1024

export function redactHubLog(value, secrets = []) {
  let text = String(value)
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret) text = text.split(secret).join('***')
  }
  return text
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/?#\s]+@/gi, '$1***@')
    .replace(new RegExp('(/mcp/)[a-f0-9]{48}(/)', 'gi'), '$1***$2')
    .replace(/([?&](?:token|key|api[_-]?key|apikey|secret|password|auth|access[_-]?token)=)[^&#\s]+/gi, '$1***')
    .replace(/\bBearer\s+[^\s"',;}]+/gi, 'Bearer ***')
    .replace(/((?:["']?)(?:capability[_-]?token|admin[_-]?token|x-omtc-admin-token|api[_-]?key|authorization|token|secret|password)(?:["']?)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1***')
    .replace(/\b[a-f0-9]{48}\b/gi, '***')
}

export function prepareHubLog(path, incomingBytes = 8192) {
  mkdirSync(dirname(path), { recursive: true })
  let size = 0
  try { size = statSync(path).size } catch {}
  if (size + incomingBytes > HUB_LOG_MAX_BYTES) {
    copyFileSync(path, path + '.1')
    truncateSync(path, 0)
  }
}

export function createHubLogger(path, secrets = []) {
  let closed = false
  const log = message => {
    if (closed || !path) return
    // Redact the complete message before imposing a byte/line bound.
    const line = Buffer.from(new Date().toISOString() + ' ' + redactHubLog(message, secrets).replace(/\r/g, '') + '\n')
    const boundedLine = line.length > HUB_LOG_MAX_BYTES ? line.subarray(0, HUB_LOG_MAX_BYTES) : line
    try {
      prepareHubLog(path, boundedLine.length)
      appendFileSync(path, boundedLine, { mode: 0o600 })
    } catch {}
  }
  log.close = () => { closed = true }
  return log
}

export function captureHubStderr(stream, log, label) {
  const decoder = new StringDecoder('utf8')
  let buffer = ''
  let dropping = false
  let windowStart = Date.now()
  let lines = 0
  let suppressed = 0
  const emit = line => {
    if (Date.now() - windowStart >= 1000) {
      if (suppressed) log(`${label} stderr suppressed ${suppressed} lines`)
      windowStart = Date.now()
      lines = 0
      suppressed = 0
    }
    if (lines++ < 20) log(`${label} stderr ${line}`)
    else suppressed++
  }
  const consume = text => {
    for (const part of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      const complete = part.endsWith('\n')
      if (!dropping && buffer.length + part.length <= 32768) buffer += part
      else { buffer = ''; dropping = true }
      if (complete) {
        emit(dropping ? '[oversized line omitted]' : buffer.trimEnd())
        buffer = ''
        dropping = false
      }
    }
  }
  stream.on('data', chunk => consume(decoder.write(chunk)))
  stream.on('end', () => {
    consume(decoder.end())
    if (buffer || dropping) emit(dropping ? '[oversized line omitted]' : buffer)
    if (suppressed) log(`${label} stderr suppressed ${suppressed} lines`)
  })
}
