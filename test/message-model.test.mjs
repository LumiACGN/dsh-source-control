/**
 * 提交信息模型路由测试：辅助模型（含 automatic 候选）、主模型回退、推理等级
 * 兼容，以及生成器把路由写进请求。
 *
 * 运行：node test/message-model.test.mjs
 */

import assert from 'node:assert/strict'

import {
  createMessageModelResolver,
  readAuxiliaryConfig,
  resolvePrimaryModel,
  pickReasoningEffort,
} from '../src/host/model.js'
import { MAX_SUBJECT_LENGTH, createCommitMessageGenerator, sanitizeMessage } from '../src/host/messages.js'

/**
 * 构造一个假 Host 上下文。
 * @param {{ auxiliary?: object | null, primary?: {provider: string, model: string}, catalog?: string[], efforts?: string[], defaultEffort?: string }} options 选项。
 */
function makeCtx(options = {}) {
  const primary = options.primary ?? { provider: 'bailian', model: 'deepseek-v4.1-flash-1017' }
  const catalog = new Set(options.catalog ?? [])
  const efforts = options.efforts ?? ['off', 'high', 'max']
  const requests = []
  const ctx = {
    requests,
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ ...primary, reasoningEffort: 'max' }) }
      if (name === 'settings') {
        return {
          describe: () => (options.auxiliary === null
            ? []
            : [{ ns: 'auxiliary-model', value: options.auxiliary ?? { model: 'automatic', reasoningEffort: 'max', candidates: [] } }]),
        }
      }
      if (name === 'llm') {
        return {
          listProviders: () => [{ id: primary.provider }],
          listModels: async () => [{ id: primary.model }],
          isModelInCatalog: async (provider, model) => catalog.has(`${provider}/${model}`),
          resolveModelInfo: async () => ({ reasoning: { efforts: efforts.map(id => ({ id })), defaultEffort: options.defaultEffort ?? efforts[0] } }),
          stream(request) {
            requests.push(request)
            return (async function* stream() {
              yield { type: 'text-delta', index: 0, text: 'feat(test): 用 {model} 生成'.replace('{model}', request.model) }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      }
      return undefined
    },
  }
  return ctx
}

// 1. 辅助模型固定一对 provider+model，并带上受支持的推理等级
{
  const ctx = makeCtx({ auxiliary: { model: { provider: 'bailian', model: 'qwen-max' }, reasoningEffort: 'high', candidates: [] } })
  assert.equal(readAuxiliaryConfig(ctx)?.model?.model, 'qwen-max')
  const route = await createMessageModelResolver(ctx)()
  assert.deepEqual(route, { provider: 'bailian', model: 'qwen-max', source: 'auxiliary', reasoningEffort: 'high' })
}

// 1b. ns 被包成 include:auxiliary-model 时同样能读到
{
  const ctx = makeCtx({ auxiliary: { model: { provider: 'p', model: 'm' }, reasoningEffort: undefined } })
  const original = ctx.get
  ctx.get = name => {
    const settings = original(name)
    if (name !== 'settings') return settings
    return {
      describe: () => settings.describe().map(row => ({ ...row, ns: `include:${row.ns}` })),
    }
  }
  const route = await createMessageModelResolver(ctx)()
  assert.equal(route.provider, 'p')
  assert.equal(route.source, 'auxiliary')
}

// 2. automatic + 候选：取第一个已登记模型
{
  const ctx = makeCtx({
    auxiliary: { model: 'automatic', reasoningEffort: 'max', candidates: [{ provider: 'a', model: 'm1' }, { provider: 'b', model: 'm2' }] },
    catalog: ['b/m2'],
  })
  const route = await createMessageModelResolver(ctx)()
  assert.equal(route.provider, 'b')
  assert.equal(route.model, 'm2')
  assert.equal(route.source, 'candidate')
}

// 3. automatic 全部未命中 → 主模型
{
  const ctx = makeCtx({ auxiliary: { model: 'automatic', reasoningEffort: 'max', candidates: [{ provider: 'a', model: 'm1' }] } })
  const route = await createMessageModelResolver(ctx)()
  assert.equal(route.provider, 'bailian')
  assert.equal(route.source, 'primary-fallback')
  assert.equal(route.reasoningEffort, undefined)
}

// 4. 没有 settings 服务 → 主模型
{
  const ctx = makeCtx({ auxiliary: null })
  const route = await createMessageModelResolver(ctx)()
  assert.equal(route.source, 'primary-fallback')
  const explicit = await createMessageModelResolver(ctx, { messageModel: 'primary' })()
  assert.equal(explicit.source, 'primary')
}

// 5. 主模型回退：没有默认模型时取第一个 provider 的首个模型
{
  const ctx = makeCtx()
  ctx.get = (() => undefined)
  const llm = makeCtx().get('llm')
  const fake = {
    get(name) {
      if (name === 'llm') return llm
      return undefined
    },
  }
  const route = await resolvePrimaryModel(fake)
  assert.deepEqual(route, { provider: 'bailian', model: 'deepseek-v4.1-flash-1017' })
}

// 6. 推理等级不被支持时退回模型默认等级
{
  const ctx = makeCtx({ efforts: ['off', 'low'], defaultEffort: 'off' })
  const effort = await pickReasoningEffort(ctx, { provider: 'p', model: 'm' }, 'max')
  assert.deepEqual(effort, { reasoningEffort: 'off' })
  const none = await pickReasoningEffort(makeCtx({ efforts: [] }), { provider: 'p', model: 'm' }, 'max')
  assert.deepEqual(none, {})
}

// 7. 生成器把路由与推理等级写进请求
{
  const ctx = makeCtx({ auxiliary: { model: { provider: 'bailian', model: 'qwen-max' }, reasoningEffort: 'high' } })
  const generator = createCommitMessageGenerator(ctx, {
    maxDiffChars: 100,
    resolveModel: createMessageModelResolver(ctx),
  })
  const result = await generator({
    repositoryName: 'demo',
    branch: 'master',
    stagedFiles: ['a.md'],
    changedFiles: [],
    untrackedFiles: [],
    diffText: '+changed',
    hasStaged: true,
  })
  assert.equal(result.provider, 'bailian')
  assert.equal(result.model, 'qwen-max')
  assert.equal(result.source, 'auxiliary')
  assert.equal(result.reasoningEffort, 'high')
  assert.equal(result.message, 'feat(test): 用 qwen-max 生成')
  const request = ctx.requests[0]
  assert.equal(request.provider, 'bailian')
  assert.equal(request.model, 'qwen-max')
  assert.equal(request.reasoningEffort, 'high')
  assert.equal(request.maxTokens, 600)
  assert.match(request.messages[0].content[0].text, /^仓库：demo/m)
}

// 8. 超长 diff 截断
{
  const ctx = makeCtx({ auxiliary: { model: { provider: 'p', model: 'm' }, reasoningEffort: undefined } })
  const generator = createCommitMessageGenerator(ctx, { maxDiffChars: 10, resolveModel: createMessageModelResolver(ctx) })
  await generator({ repositoryName: 'r', branch: 'b', diffText: 'x'.repeat(500), hasStaged: false })
  assert.match(ctx.requests[0].messages[0].content[0].text, /diff 已截断/)
}

// 9. 提示词要求严格单行、50 字以内、禁止列表与代码块
{
  const ctx = makeCtx({ auxiliary: { model: { provider: 'p', model: 'm' }, reasoningEffort: undefined } })
  const generator = createCommitMessageGenerator(ctx, { resolveModel: createMessageModelResolver(ctx) })
  await generator({ repositoryName: 'r', branch: 'b', diffText: '+x', hasStaged: true })
  const system = ctx.requests[0].system
  assert.match(system, /严格一行/u)
  assert.match(system, /不超过 50 个字符/u)
  assert.match(system, /项目符号列表/u)
  assert.match(system, /Markdown 代码块/u)
}

// 10. 硬清洗：代码块 + 多行 + 列表 + 引号 → 只剩一行
{
  const dirty = '```text\n提交信息：feat(ui): 优化提交框高度\n\n- 修复裁切\n- 移除重复按钮\n```'
  assert.equal(sanitizeMessage(dirty), 'feat(ui): 优化提交框高度')
  assert.equal(sanitizeMessage('- fix(api): 修正空指针'), 'fix(api): 修正空指针')
  assert.equal(sanitizeMessage('* docs: 补充说明'), 'docs: 补充说明')
  assert.equal(sanitizeMessage('1. chore: 升级依赖'), 'chore: 升级依赖')
  assert.equal(sanitizeMessage('  “feat: 支持深色主题”  '), 'feat: 支持深色主题')
  assert.equal(sanitizeMessage('feat: 第一行\n\n第二行正文\n- 列表'), 'feat: 第一行')
  assert.equal(sanitizeMessage('feat(scope):  多余   空白'), 'feat(scope): 多余 空白')
  assert.equal(sanitizeMessage('   \n\n  '), '')
  assert.equal(sanitizeMessage(null), '')
}

// 11. 超长主题被截到 50 字以内，且保留 type(scope) 前缀
{
  const long = `feat(source-control): ${'这是一段非常长的中文概括'.repeat(10)}`
  const cleaned = sanitizeMessage(long)
  assert.ok(cleaned.length <= MAX_SUBJECT_LENGTH, `长度应 <= ${MAX_SUBJECT_LENGTH}，实际 ${cleaned.length}`)
  assert.ok(cleaned.startsWith('feat(source-control): '))
  const noSeparator = sanitizeMessage('x'.repeat(120))
  assert.equal(noSeparator.length, MAX_SUBJECT_LENGTH)
}

// 12. 生成器端到端：模型返回多行脏文本，回填的仍是一行
{
  const dirty = '```markdown\nfeat(ui): 精简提交框\n\n- 移除内嵌按钮\n* 自动增高\n```'
  const inner = makeCtx({ auxiliary: { model: { provider: 'p', model: 'm' }, reasoningEffort: undefined } })
  const originalGet = inner.get
  inner.get = name => {
    const service = originalGet(name)
    if (name !== 'llm') return service
    return {
      ...service,
      stream(request) {
        this.lastRequest = request
        return (async function* stream() {
          yield { type: 'text-delta', index: 0, text: dirty }
          yield { type: 'finish', reason: { kind: 'stop' } }
        })()
      },
    }
  }
  const generator = createCommitMessageGenerator(inner, { resolveModel: createMessageModelResolver(inner) })
  const result = await generator({ repositoryName: 'r', branch: 'b', diffText: '+x', hasStaged: true })
  assert.equal(result.message, 'feat(ui): 精简提交框')
  assert.equal(result.message.includes('\n'), false)
}

console.log('message-model.test.mjs 通过')
