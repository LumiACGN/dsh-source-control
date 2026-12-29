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
    if (size > MAX_BODY_BYTES) throw new ScopeError('请求体过大', 'body-too-large')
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
 * 把异常映射为结构化错误。
 * @param {unknown} error 异常。
 * @returns {{ status: number, error: object }} 响应描述。
 */
function toFailure(error) {
  if (error instanceof ScopeError) {
    return { status: 400, error: { code: error.code, message: error.message } }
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
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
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
      const value = await operation(body)
      sendJson(res, 200, { ok: true, value })
    } catch (error) {
      const failure = toFailure(error)
      sendJson(res, failure.status, { ok: false, error: failure.error })
    }
  }
}
