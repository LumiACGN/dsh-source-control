/**
 * 插件宿主端入口。
 *
 * 职责：注册一个受认证保护的 HTTP 路由，把面板需要的能力（全工作区仓库扫描、
 * 状态读取、暂存/提交/同步、diff 预览、AI 提交信息）暴露给同源的 Client 半。
 * 扫描范围由 `workspaceRegistry` 解析（工作区实体不带目录，目录在默认环境里），
 * 手动添加的目录持久化在插件数据目录内。
 */

import { createApiHandler } from './api.js'
import { createDirectoryRegistry } from './directories.js'
import { createGitRunner } from './git.js'
import { createCommitMessageGenerator } from './messages.js'
import { createMessageModelResolver } from './model.js'
import { createOperations } from './operations.js'
import { createPreferences } from './preferences.js'
import { createRepositoryScope } from './scope.js'

/** Client 与 Host 之间的固定接口路径，双方各自硬编码同一常量。 */
const API_PATH = '/dsh-source-control/api'

/** 默认配置，可在 profile 的 `cordis.patch.yml` 中按行覆盖。 */
const DEFAULT_CONFIG = {
  /** 仓库扫描的最大深度（工作区根为 0）。 */
  maxScanDepth: 2,
  /** 传给模型的 diff 截断长度。 */
  messageMaxDiffChars: 12_000,
  /** 前端自动刷新状态的间隔毫秒数（0 表示不自动刷新）。 */
  pollIntervalMs: 20_000,
  /** 额外扫描目录（等价于在「管理目录」里添加，但由配置固定）。 */
  extraDirectories: [],
  /** 提交信息生成用哪个模型：auxiliary=设置里的辅助模型，primary=默认 Agent 模型。 */
  messageModel: 'auxiliary',
  /** 拉取策略默认值：rebase（线性历史）或 merge。界面上的切换会持久化覆盖它。 */
  pullStrategy: 'rebase',
  /** 同时执行的 git 子进程上限（多仓库刷新时防止 Windows 卡顿）。 */
  maxConcurrency: 6,
}

/** 缺少 webServer 时插件不激活，避免在无 Web 界面的组合里报错。 */
export const inject = ['webServer']

/**
 * 插件主体。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @param {Partial<typeof DEFAULT_CONFIG>} [rawConfig] 配置行。
 */
export function apply(ctx, rawConfig) {
  const config = { ...DEFAULT_CONFIG, ...(rawConfig ?? {}) }
  const git = createGitRunner()
  const directories = createDirectoryRegistry(ctx, config)
  const scope = createRepositoryScope(ctx, directories)
  const preferences = createPreferences(config)
  const resolveMessageModel = createMessageModelResolver(ctx, { messageModel: config.messageModel })
  const generator = createCommitMessageGenerator(ctx, {
    maxDiffChars: config.messageMaxDiffChars,
    resolveModel: resolveMessageModel,
  })
  const operations = createOperations({ ctx, git, scope, directories, preferences, generator, config })
  const handler = createApiHandler({ operations, apiPath: API_PATH })
  ctx.effect(
    () => () => { if (typeof git.dispose === 'function') git.dispose() },
    'source-control: git cleanup',
  )
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: API_PATH, handler }),
    'source-control: git api route',
  )
}
