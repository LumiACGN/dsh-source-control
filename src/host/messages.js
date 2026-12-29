/**
 * AI 提交信息生成。
 *
 * 模型路由由调用方注入：默认跟随 DSH「设置 → 模型 → 辅助模型」，未配置或
 * 不可读时回退默认 Agent 模型（见 model.js）。生成的文本只回传给前端填入
 * 输入框，插件自身永不自动提交。
 */

import { GitError } from './git.js'
import { resolvePrimaryModel } from './model.js'

/** 提交信息主题行的最大长度（字符数）。 */
export const MAX_SUBJECT_LENGTH = 50

/** 提示词：约束严格单行的 Conventional Commits 中文主题。 */
const SYSTEM_PROMPT = [
  '你是一名 Git 提交信息撰写助手。',
  '任务：把给出的代码改动概括成一条 Git 提交信息。',
  '硬性要求：',
  '1. 只输出严格一行文本，总长度不超过 50 个字符。',
  '2. 格式为 `<type>(<scope>): <简短中文概括>`；改动面较广或难以归类时可省略 `(<scope>)`；',
  '   type 取 feat / fix / refactor / perf / docs / test / build / chore / style 之一；',
  '   scope 用改动最集中的目录或模块名，尽量短。',
  '3. 概括用中文，不超过 30 个字，不加句号，不复述文件名清单。',
  '4. 严禁输出：空行、第二行正文、`-` 或 `*` 项目符号列表、Markdown 代码块（```）、引号、',
  '   任何解释说明、前后缀、问候语或“以下是”之类的引导语。',
  '只输出那一行提交信息。',
].join('\n')

/**
 * 把模型输出压成一条干净的单行提交信息。
 *
 * 模型偶尔会不听话：加代码块、加引号、先解释一句、或给出多行正文。这里按顺序
 * 去壳 → 取第一行 → 去掉列表符号与标签前缀 → 收敛空白 → 限制长度，保证落库
 * 到输入框的永远只有一行。
 * @param {string} raw 原始输出。
 * @returns {string} 提交信息（单行，可能为空串）。
 */
export function sanitizeMessage(raw) {
  let text = String(raw ?? '')
  // 1. 去 Markdown 代码块围栏（整段包裹，或行内残留的 ``` 片段）。
  text = text.replace(/```[a-zA-Z]*/gu, '')
  // 2. 去首尾引号与常见引导语。
  text = text.trim()
  text = text.replace(/^(提交信息|提交说明|commit message|subject)\s*[:：]\s*/iu, '').trim()
  text = text.replace(/^["'“”‘’`]+/u, '').replace(/["'“”‘’`]+$/u, '').trim()
  // 3. 拆行后只取第一行非空内容。
  const firstLine = text.split(/\r?\n/).map(line => line.trim()).find(line => line.length > 0) ?? ''
  text = firstLine
  // 4. 去掉行首列表符号与编号（`- `、`* `、`1. `），再去一次引号。
  text = text.replace(/^(?:[-*+•]\s+|\d+[.)、]\s+)/u, '').trim()
  text = text.replace(/^["'“”‘’`]+/u, '').replace(/["'“”‘’`]+$/u, '').trim()
  // 5. 收敛内部空白与零宽字符。
  text = text.replace(/[\u200b-\u200d\ufeff]/gu, '').replace(/\s{2,}/gu, ' ').trim()
  if (text === '') return ''
  return clampSubject(text)
}

/**
 * 把主题行限制在 {@link MAX_SUBJECT_LENGTH} 以内：优先截断冒号后的概括。
 * @param {string} subject 单行主题。
 * @returns {string} 限长后的主题。
 */
function clampSubject(subject) {
  if (subject.length <= MAX_SUBJECT_LENGTH) return subject
  const separator = subject.indexOf(': ')
  if (separator > 0 && separator < MAX_SUBJECT_LENGTH - 8) {
    const prefix = subject.slice(0, separator + 2)
    const room = MAX_SUBJECT_LENGTH - prefix.length
    return `${prefix}${subject.slice(separator + 2, separator + 2 + room)}`.trimEnd()
  }
  return subject.slice(0, MAX_SUBJECT_LENGTH).trimEnd()
}

/**
 * 创建提交信息生成器。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @param {{ maxDiffChars?: number, resolveModel?: () => Promise<{ provider: string, model: string, reasoningEffort?: string, source?: string }> }} [options] 选项。
 * @returns {(input: object) => Promise<{ message: string, provider: string, model: string, source: string, reasoningEffort: string | null }>} 生成器。
 */
export function createCommitMessageGenerator(ctx, options = {}) {
  const maxDiffChars = options.maxDiffChars ?? 12_000
  const resolveModel = options.resolveModel ?? (() => resolvePrimaryModel(ctx))

  /**
   * @param {{ repositoryName?: string, branch?: string, stagedFiles?: string[], changedFiles?: string[], untrackedFiles?: string[], diffText?: string, hasStaged?: boolean }} input 仓库改动摘要。
   * @returns {Promise<{ message: string, provider: string, model: string, source: string, reasoningEffort: string | null }>} 生成结果。
   */
  return async function generate(input) {
    const llm = ctx.get('llm')
    if (llm === undefined) throw new GitError('当前没有可用的模型服务', { code: 'no-model' })
    const route = await resolveModel()
    const diff = String(input.diffText ?? '')
    const truncatedDiff = diff.length > maxDiffChars
      ? `${diff.slice(0, maxDiffChars)}\n…（diff 已截断，共 ${diff.length} 字符）`
      : diff
    const staged = input.stagedFiles ?? []
    const changed = input.changedFiles ?? []
    const untracked = input.untrackedFiles ?? []
    const sections = [
      `仓库：${input.repositoryName ?? '(未知)'}`,
      `分支：${input.branch ?? '(未知)'}`,
      input.hasStaged === true ? '改动来源：已暂存区的 git diff --cached' : '改动来源：工作区 git diff + 未跟踪文件',
      staged.length > 0 ? `已暂存文件（${staged.length}）：\n${staged.slice(0, 80).join('\n')}` : '',
      changed.length > 0 ? `未暂存文件（${changed.length}）：\n${changed.slice(0, 80).join('\n')}` : '',
      untracked.length > 0 ? `未跟踪文件（${untracked.length}）：\n${untracked.slice(0, 80).join('\n')}` : '',
      truncatedDiff.trim() === '' ? '（没有可用的文本差异，请只依据文件列表概括改动）' : `Diff：\n${truncatedDiff}`,
    ].filter(section => section !== '')
    const request = {
      provider: route.provider,
      model: route.model,
      system: SYSTEM_PROMPT,
      temperature: 0.2,
      maxTokens: 600,
      messages: [{ role: 'user', content: [{ type: 'text', text: sections.join('\n\n') }] }],
      ...(typeof route.reasoningEffort === 'string' ? { reasoningEffort: route.reasoningEffort } : {}),
    }
    let text = ''
    let failure = null
    const stream = llm.stream(request)
    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta') text += String(chunk.text ?? '')
      if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
        failure = chunk.reason.failure ?? null
      }
    }
    if (failure !== null) {
      throw new GitError(`模型调用失败：${String(failure.message ?? '未知错误')}`, { code: failure.code ?? 'llm-failed' })
    }
    const message = sanitizeMessage(text)
    if (message === '') throw new GitError('模型没有返回可用的提交信息', { code: 'llm-empty' })
    return {
      message,
      provider: route.provider,
      model: route.model,
      source: route.source ?? 'primary',
      reasoningEffort: route.reasoningEffort ?? null,
    }
  }
}
