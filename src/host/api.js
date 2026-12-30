/**
 * 源码控制的 HTTP 接口层。
 *
 * 以 `prefix` 路由挂在 DSH 的 webServer 上，路径形如
 * `/dsh-source-control/api/<action>`。路由默认要求已认证的页面会话，因此只有
 * 已打开的本机页面能调用。请求体为 JSON，响应统一为
 * `{ ok: true, value }` 或 `{ ok: false, error: { code, message, detail } }`。
 */

import { GitError } from './git.js'
import { ScopeError } from './scope.js'

/** 请求体上限：提交信息与文件列表都远小于此值。 */
const MAX_BODY_BYTES = 2 * 1024 * 1024

/**
 * 写回 JSON 响应。
 * @param {import('node:http').ServerResponse} res 响应对象。
 * @param {number} status HTTP 状态码。
 * @param {unknown} payload 内容。
 */
function sendJson(res, status, payload) {
  if (res.writableEnded === true || res.destroyed === true) return
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

/**
 * 读取并解析 JSON 请求体。
 * @param {import('node:http').IncomingMessage} req 请求对象。
 * @returns {Promise<Record<string, unknown>>} 请求体。
 */
async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) {
      if (typeof req.destroy === 'function') req.destroy()
      throw new ScopeError('请求体过大', 'body-too-large')
    }
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  try {
    const parsed = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    throw new ScopeError('请求体不是合法 JSON', 'body-invalid')
  }
}

/**
 * 读取大小写不敏感的请求头。
 * @param {import('node:http').IncomingMessage} req 请求对象。
 * @param {string} name 小写头名。
 * @returns {string} 头值。
 */
function readHeader(req, name) {
  const headers = req.headers ?? {}
  const direct = headers[name]
  if (typeof direct === 'string') return direct
  if (Array.isArray(direct) && typeof direct[0] === 'string') return direct[0]
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue
    if (typeof value === 'string') return value
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
  }
  return ''
}

/**
 * 把异常映射为结构化错误。
 * @param {unknown} error 异常。
 * @returns {{ status: number, error: object }} 响应描述。
 */
function toFailure(error) {
  if (error instanceof ScopeError) {
    const status = error.code === 'body-too-large' ? 413 : 400
    return { status, error: { code: error.code, message: error.message } }
  }
  if (error instanceof GitError) {
    return {
      status: 400,
      error: {
        code: error.code,
        message: error.message,
        detail: error.summary,
        ...(Array.isArray(error.conflicts) ? { conflicts: error.conflicts } : {}),
      },
    }
  }
  if (error instanceof Error && typeof error.code === 'string' && error.code !== '') {
    return { status: 400, error: { code: error.code, message: error.message } }
  }
  const message = error instanceof Error ? error.message : String(error)
  return { status: 500, error: { code: 'internal-error', message } }
}

/**
 * 创建 HTTP 处理器。
 * @param {{ operations: Record<string, Function>, apiPath: string }} deps 依赖。
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>} 处理器。
 */
export function createApiHandler({ operations, apiPath }) {
  const prefix = apiPath.endsWith('/') ? apiPath : `${apiPath}/`

  return async function handle(req, res) {
    try {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: { code: 'method-not-allowed', message: '源码控制接口只接受 POST' } })
        return
      }
      const contentType = readHeader(req, 'content-type').trim().toLowerCase()
      if (!contentType.startsWith('application/json')) {
        sendJson(res, 415, { ok: false, error: { code: 'unsupported-media-type', message: '请求必须使用 application/json' } })
        return
      }
      const fetchSite = readHeader(req, 'sec-fetch-site').trim().toLowerCase()
      if (fetchSite !== '' && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        sendJson(res, 403, { ok: false, error: { code: 'csrf-rejected', message: '已拒绝跨站请求' } })
        return
      }
      if (readHeader(req, 'x-dsh-source-control').trim() !== '1') {
        sendJson(res, 403, { ok: false, error: { code: 'csrf-rejected', message: '缺少必要的同源校验头' } })
        return
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (!url.pathname.startsWith(prefix)) {
        sendJson(res, 404, { ok: false, error: { code: 'unknown-endpoint', message: '未知接口' } })
        return
      }
      const action = url.pathname.slice(prefix.length).replace(/\/+$/, '')
      const operation = Object.hasOwn(operations, action) ? operations[action] : undefined
      if (typeof operation !== 'function') {
        sendJson(res, 404, { ok: false, error: { code: 'unknown-action', message: `未知操作：${action}` } })
        return
      }
      const body = await readJsonBody(req)
      const abortController = new AbortController()
      const onClose = () => {
        if (res.writableEnded !== true) abortController.abort()
      }
      if (typeof res.on === 'function') res.on('close', onClose)
      try {
        const value = await operation(body, { signal: abortController.signal })
        if (abortController.signal.aborted) return
        sendJson(res, 200, { ok: true, value })
      } finally {
        if (typeof res.off === 'function') res.off('close', onClose)
        else if (typeof res.removeListener === 'function') res.removeListener('close', onClose)
      }
    } catch (error) {
      const failure = toFailure(error)
      sendJson(res, failure.status, { ok: false, error: failure.error })
    }
  }
}
