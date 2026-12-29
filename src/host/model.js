/**
 * 提交信息生成所用的模型路由。
 *
 * 默认跟随 DSH「设置 → 模型 → 辅助模型」里的共用辅助模型（`auxiliary-model`
 * 配置行的 `model` / `reasoningEffort`）：可以是一对固定的 provider+model，
 * 也可以是默认的 `automatic`（按 `candidates` 顺序匹配第一个已登记模型）。
 * 全部未命中、或设置不可读时，回退到默认 Agent 模型（主模型）。
 */

/** 常用辅助模型配置行的 entry id。 */
const AUXILIARY_ROW_ID = 'auxiliary-model'

/**
 * 读取 `auxiliary-model` 行的当前生效配置。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @returns {{ model?: unknown, reasoningEffort?: unknown, candidates?: unknown } | null} 配置。
 */
export function readAuxiliaryConfig(ctx) {
  const settings = ctx.get('settings')
  if (typeof settings?.describe !== 'function') return null
  let descriptors
  try {
    descriptors = settings.describe({ redactSecrets: true })
  } catch {
    return null
  }
  if (!Array.isArray(descriptors)) return null
  const descriptor = descriptors.find((entry) => {
    const ns = String(entry?.ns ?? '')
    // settings.describe() 以 profile 行 id 作为 ns；兼容被包裹成 include:<id> 的组合。
    return ns === AUXILIARY_ROW_ID || ns.endsWith(`:${AUXILIARY_ROW_ID}`)
  })
  const value = descriptor?.value
  if (value === null || typeof value !== 'object') return null
  return {
    model: value.model,
    reasoningEffort: value.reasoningEffort,
    candidates: value.candidates,
  }
}

/**
 * 解析默认 Agent 模型（主模型）。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @returns {Promise<{ provider: string, model: string }>} 路由。
 */
export async function resolvePrimaryModel(ctx) {
  const agentDefaultModel = ctx.get('agentDefaultModel')
  try {
    const selection = agentDefaultModel?.currentSelection?.()
    if (typeof selection?.provider === 'string' && typeof selection?.model === 'string') {
      return { provider: selection.provider, model: selection.model }
    }
  } catch {
    // 默认模型不可用时继续走 provider 回退。
  }
  const llm = ctx.get('llm')
  if (typeof llm?.listProviders !== 'function') {
    throw new Error('当前没有可用的模型服务')
  }
  for (const provider of llm.listProviders()) {
    const models = await llm.listModels(provider.id).catch(() => [])
    if (models.length > 0) return { provider: provider.id, model: models[0].id }
  }
  throw new Error('当前没有可用的模型服务')
}

/**
 * 按辅助模型配置解析路由。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @param {{ model?: unknown, candidates?: unknown }} config 辅助模型配置。
 * @param {{ provider: string, model: string }} primary 主模型。
 * @returns {Promise<{ provider: string, model: string, source: string }>} 路由。
 */
async function routeFromAuxiliary(ctx, config, primary) {
  const model = config.model
  if (model !== null && typeof model === 'object') {
    const pinned = /** @type {{ provider?: unknown, model?: unknown }} */ (model)
    if (typeof pinned.provider === 'string' && typeof pinned.model === 'string') {
      return { provider: pinned.provider, model: pinned.model, source: 'auxiliary' }
    }
  }
  if (typeof model === 'string' && model !== 'automatic') {
    // 'primary'，或任务行含义上的 'auxiliary'：都指辅助模型之外的兜底，按主模型处理。
    return { ...primary, source: 'primary' }
  }
  const llm = ctx.get('llm')
  const candidates = Array.isArray(config.candidates) ? config.candidates : []
  for (const candidate of candidates) {
    const entry = /** @type {{ provider?: unknown, model?: unknown }} */ (candidate)
    if (typeof entry?.provider !== 'string' || typeof entry?.model !== 'string') continue
    const known = await (typeof llm?.isModelInCatalog === 'function'
      ? llm.isModelInCatalog(entry.provider, entry.model).catch(() => false)
      : Promise.resolve(false))
    if (known === true) return { provider: entry.provider, model: entry.model, source: 'candidate' }
  }
  if (candidates.length === 0) {
    // 没有候选清单时无法判断 automatic，直接用主模型。
    return { ...primary, source: 'primary-fallback' }
  }
  return { ...primary, source: 'primary-fallback' }
}

/**
 * 让请求的推理等级贴着目标模型的能力：不支持时退回模型默认等级。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @param {{ provider: string, model: string }} route 路由。
 * @param {unknown} requested 期望的推理等级。
 * @returns {Promise<{ reasoningEffort?: string }>} 可选的推理等级字段。
 */
export async function pickReasoningEffort(ctx, route, requested) {
  if (typeof requested !== 'string' || requested.length === 0) return {}
  const llm = ctx.get('llm')
  if (typeof llm?.resolveModelInfo !== 'function') return { reasoningEffort: requested }
  const info = await llm.resolveModelInfo(route.provider, route.model).catch(() => null)
  const efforts = Array.isArray(info?.reasoning?.efforts)
    ? info.reasoning.efforts.map(effort => String(effort?.id)).filter(id => id.length > 0)
    : []
  if (efforts.length === 0) return {}
  if (efforts.includes(requested)) return { reasoningEffort: requested }
  const fallback = typeof info?.reasoning?.defaultEffort === 'string' ? info.reasoning.defaultEffort : efforts[efforts.length - 1]
  return { reasoningEffort: fallback }
}

/**
 * 创建提交信息模型的解析器。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @param {{ messageModel?: 'auxiliary' | 'primary' }} [options] 选项。
 * @returns {() => Promise<{ provider: string, model: string, reasoningEffort?: string, source: string }>} 解析器。
 */
export function createMessageModelResolver(ctx, options = {}) {
  const source = options.messageModel === 'primary' ? 'primary' : 'auxiliary'
  return async function resolve() {
    const primary = await resolvePrimaryModel(ctx)
    if (source === 'primary') return { ...primary, source: 'primary' }
    const config = readAuxiliaryConfig(ctx)
    if (config === null) return { ...primary, source: 'primary-fallback' }
    const route = await routeFromAuxiliary(ctx, config, primary)
    const effort = route.source === 'primary' || route.source === 'primary-fallback'
      ? {}
      : await pickReasoningEffort(ctx, route, config.reasoningEffort)
    return { ...route, ...effort }
  }
}
