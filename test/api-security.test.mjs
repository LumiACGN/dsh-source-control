/**
 * HTTP 接口安全与错误码映射测试：方法限制、JSON Content-Type、CSRF 防护、
 * 请求体上限、业务错误保留 400（不吞成 500）。
 *
 * 运行：node test/api-security.test.mjs
 */

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'

import { createApiHandler } from '../src/host/api.js'
import { GitError } from '../src/host/git.js'
import { ScopeError } from '../src/host/scope.js'

/**
 * 构造假请求对象。
 * @param {{ method?: string, url?: string, headers?: Record<string, string>, body?: string | Buffer }} options 选项。
 */
function makeReq({ method = 'POST', url = '/dsh-source-control/api/ping', headers = {}, body = '{}' } = {}) {
  const chunks = body === '' ? [] : [Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8')]
  const req = Readable.from(chunks)
  req.method = method
  req.url = url
  req.headers = headers
  req.wasDestroyed = false
  const origDestroy = req.destroy.bind(req)
  req.destroy = (...args) => { req.wasDestroyed = true; return origDestroy(...args) }
  return req
}

/** 构造假响应对象。 */
function makeRes() {
  const res = {
    status: 0,
    headers: {},
    body: '',
    json: null,
    writeHead(status, headers) {
      res.status = status
      res.headers = headers
    },
    end(payload) {
      res.body = String(payload ?? '')
      res.json = res.body === '' ? null : JSON.parse(res.body)
    },
  }
  return res
}

const handler = createApiHandler({
  apiPath: '/dsh-source-control/api',
  operations: {
    ping: async input => ({ pong: true, input }),
    scopeFail: async () => { throw new ScopeError('越界', 'path-out-of-scope') },
    gitFail: async () => { throw new GitError('git 失败', { code: 'git-failed', summary: 'boom' }) },
    domainFail: async () => {
      const error = new Error('提交哈希格式非法')
      error.code = 'commit-invalid'
      throw error
    },
    unexpectedFail: async () => { throw new Error('boom') },
  },
})

const validHeaders = {
  'content-type': 'application/json; charset=utf-8',
  'x-dsh-source-control': '1',
  'sec-fetch-site': 'same-origin',
}

// 1. 非 POST → 405
{
  const res = makeRes()
  await handler(makeReq({ method: 'GET', headers: validHeaders }), res)
  assert.equal(res.status, 405)
  assert.equal(res.json.error.code, 'method-not-allowed')
}

// 2. 非 JSON Content-Type（例如跨站简单请求 text/plain）→ 415
{
  const res = makeRes()
  await handler(makeReq({ headers: { 'content-type': 'text/plain', 'x-dsh-source-control': '1' } }), res)
  assert.equal(res.status, 415)
  assert.equal(res.json.error.code, 'unsupported-media-type')
}

// 3. 缺少自定义头 X-DSH-Source-Control → 403
{
  const res = makeRes()
  await handler(makeReq({ headers: { 'content-type': 'application/json' } }), res)
  assert.equal(res.status, 403)
  assert.equal(res.json.error.code, 'csrf-rejected')
}

// 4. 跨站 Sec-Fetch-Site → 403
{
  const res = makeRes()
  await handler(makeReq({ headers: { ...validHeaders, 'sec-fetch-site': 'cross-site' } }), res)
  assert.equal(res.status, 403)
  assert.equal(res.json.error.code, 'csrf-rejected')
}

// 5. 请求体超 2MB → 413 且销毁连接
{
  const req = makeReq({ headers: validHeaders, body: Buffer.alloc(2 * 1024 * 1024 + 10, 'a') })
  const res = makeRes()
  await handler(req, res)
  assert.equal(res.status, 413)
  assert.equal(res.json.error.code, 'body-too-large')
  assert.equal(req.wasDestroyed, true)
}

// 6. 错误码映射：ScopeError / GitError / 业务 Error → 400；未知错误 → 500
{
  const r1 = makeRes()
  await handler(makeReq({ url: '/dsh-source-control/api/scopeFail', headers: validHeaders }), r1)
  assert.equal(r1.status, 400)
  assert.equal(r1.json.error.code, 'path-out-of-scope')

  const r2 = makeRes()
  await handler(makeReq({ url: '/dsh-source-control/api/gitFail', headers: validHeaders }), r2)
  assert.equal(r2.status, 400)
  assert.equal(r2.json.error.code, 'git-failed')

  const r3 = makeRes()
  await handler(makeReq({ url: '/dsh-source-control/api/domainFail', headers: validHeaders }), r3)
  assert.equal(r3.status, 400)
  assert.equal(r3.json.error.code, 'commit-invalid')

  const r4 = makeRes()
  await handler(makeReq({ url: '/dsh-source-control/api/unexpectedFail', headers: validHeaders }), r4)
  assert.equal(r4.status, 500)
  assert.equal(r4.json.error.code, 'internal-error')
}

// 7. 合法请求 → 200（同时允许 Sec-Fetch-Site: none）
{
  const res = makeRes()
  await handler(makeReq({ headers: { ...validHeaders, 'sec-fetch-site': 'none' }, body: '{"hello":"world"}' }), res)
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.deepEqual(res.json.value, { pong: true, input: { hello: 'world' } })
}

// 8. 客户端提前断开连接（close 先于 writableEnded）→ 透传 AbortSignal 并跳过写回
{
  let receivedSignal = null
  let endCalled = false
  let releaseOp = null
  const opGate = new Promise(resolve => { releaseOp = resolve })
  const abortHandler = createApiHandler({
    apiPath: '/dsh-source-control/api',
    operations: {
      slow: async (_input, context) => {
        receivedSignal = context?.signal ?? null
        await opGate
        return { late: true }
      },
    },
  })
  const res = new EventEmitter()
  res.writableEnded = false
  res.destroyed = false
  res.writeHead = () => {}
  res.end = () => { endCalled = true; res.writableEnded = true }
  const handlePromise = abortHandler(makeReq({ url: '/dsh-source-control/api/slow', headers: validHeaders }), res)
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(receivedSignal !== null, '应向 operation 透传 AbortSignal')
  assert.equal(receivedSignal.aborted, false)
  res.emit('close')
  assert.equal(receivedSignal.aborted, true, '连接提前关闭应立即触发 abort')
  releaseOp()
  await handlePromise
  assert.equal(endCalled, false, '请求已取消时不应继续写回响应')
}

console.log('api-security.test.mjs 通过')
