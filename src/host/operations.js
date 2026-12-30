/**
 * 源码控制业务操作。
 *
 * 扫描范围来自 {@link createDirectoryRegistry}：默认遍历 DSH 全部已登记工作区
 * （加上当前会话目录与用户手动添加的目录），逐个发现 `.git` 并按真实路径去重。
 * 所有 Git 操作只接受仓库绝对路径，先经 {@link createRepositoryScope} 校验，
 * 参数一律以数组传递，文件路径放在 `--` 之后。
 */

import fs from 'node:fs/promises'
import path from 'node:path'

import { mapLimit } from './concurrency.js'
import { buildFileDiff } from './diff.js'
import { createDesktopBridge } from './desktop.js'
import { addIgnoreRule, detectEditors, openInEditor, trashPath } from './external.js'
import { GitError } from './git.js'
import { ALL_SCOPES, pathKey } from './directories.js'
import { assertBranchName, readBranches, readCommitFileDiff, readCommitFiles, readHistory } from './history.js'
import { annotateUntracked, readNumstat } from './numstat.js'
import { applyPatch as runApplyPatch, buildHunkPatch, buildLinesPatch, splitDiff } from './patch.js'
import { EDITOR_PREFERENCES } from './preferences.js'
import { discoverRepositories, readGitMetadata, readHeadRef, readMergeState, readRebaseState, readRepositoryStatus } from './repos.js'
import { ScopeError } from './scope.js'
import { readStashDiff, readStashList } from './stash.js'

/** 传递给模型的 diff 字符上限，避免超长请求。 */
const MODEL_DIFF_LIMIT = 40_000

/**
 * 创建业务操作集合。
 * @param {{ ctx: import('@deepseek-ai/cordis').Context, git: object, scope: object, directories: object, preferences: object, generator: Function, config: object }} deps 依赖。
 * @returns {Record<string, Function>} 操作表。
 */
export function createOperations({ ctx, git, scope, directories, preferences, generator, config }) {
  // 桌面打开/定位优先走 DSH 自带的 desktopFiles 服务（与官方菜单同一实现）。
  const desktop = createDesktopBridge(ctx)

  /** 按仓库路径串行化写操作，防止并发触发 `.git/index.lock` 冲突。 */
  const repoLocks = new Map()

  /**
   * 在仓库写锁内执行操作。
   * @template T
   * @param {string} repository 仓库真实路径。
   * @param {() => Promise<T>} fn 实际操作。
   * @returns {Promise<T>} 返回值。
   */
  async function withRepoLock(repository, fn) {
    const key = pathKey(repository)
    const previous = repoLocks.get(key) ?? Promise.resolve()
    const run = previous.catch(() => {}).then(fn)
    const tail = run.catch(() => {})
    repoLocks.set(key, tail)
    try {
      return await run
    } finally {
      if (repoLocks.get(key) === tail) repoLocks.delete(key)
    }
  }

  /**
   * 判断仓库是否已有至少一次提交（HEAD 是否有效）。
   * @param {string} repository 仓库真实路径。
   * @returns {Promise<boolean>} 是否存在 HEAD。
   */
  async function hasHead(repository) {
    return (await git.safe(repository, ['rev-parse', '--verify', 'HEAD'])).ok
  }

  /**
   * 取消暂存指定路径（兼容无初始提交的 unborn HEAD 仓库）。
   * @param {string} repository 仓库真实路径。
   * @param {string[]} paths 相对路径列表。
   */
  async function unstagePaths(repository, paths) {
    const restored = await git.safe(repository, ['restore', '--staged', '--', ...paths])
    if (restored.ok) return
    if (await hasHead(repository)) {
      await git.run(repository, ['reset', 'HEAD', '--', ...paths], { fallbackMessage: '取消暂存失败' })
      return
    }
    await git.run(repository, ['rm', '--cached', '-r', '-f', '--', ...paths], { fallbackMessage: '取消暂存失败' })
  }

  /**
   * 恢复指定文件的工作区到索引态。
   * @param {string} repository 仓库真实路径。
   * @param {string} relativePath 相对路径。
   */
  async function restoreWorktree(repository, relativePath) {
    const restored = await git.safe(repository, ['restore', '--worktree', '--', relativePath])
    if (restored.ok) return
    await git.run(repository, ['checkout', '--', relativePath], { fallbackMessage: '丢弃更改失败' })
  }

  /**
   * 推送到远端（无上游时自动建立跟踪），统一 300s 超时与准确错误摘要。
   * @param {string} repository 仓库真实路径。
   * @returns {Promise<string>} 推送输出。
   */
  async function pushOnce(repository) {
    const direct = await git.safe(repository, ['push'], { timeoutMs: 300_000 })
    if (direct.ok) return direct.stdout.trim()
    const status = await statusOf(repository)
    const remotes = await git.safe(repository, ['remote'])
    const names = remotes.ok ? remotes.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean) : []
    const remote = names.includes('origin') ? 'origin' : names[0]
    const branch = status.branch
    if (remote === undefined || branch === '—' || branch === 'HEAD' || remote.startsWith('-') || branch.startsWith('-')) {
      throw new GitError(direct.summary === '' ? '推送失败' : `推送失败：${direct.summary}`, { code: 'push-failed', summary: direct.summary })
    }
    const retry = await git.safe(repository, ['push', '--set-upstream', '--', remote, `refs/heads/${branch}`], { timeoutMs: 300_000 })
    if (!retry.ok) {
      const summary = retry.summary || direct.summary
      throw new GitError(summary === '' ? '推送失败' : `推送失败：${summary}`, { code: 'push-failed', summary })
    }
    return retry.stdout.trim()
  }

  /**
   * 解析并校验仓库路径。
   * @param {{ repo?: unknown }} input 请求参数。
   * @returns {Promise<string>} 仓库真实路径。
   */
  async function locate(input) {
    const { repository } = await scope.resolveRepository(input.repo)
    return repository
  }

  /**
   * 读取仓库状态。
   * @param {string} repository 仓库真实路径。
   * @returns {Promise<object>} 状态。
   */
  function statusOf(repository) {
    return readRepositoryStatus(git, { path: repository, name: repository.split(/[\\/]/).pop() ?? repository, primary: false })
  }

  /**
   * 切换失败：带出 git 原始摘要，并给出处置建议（不加强制参数）。
   * @param {{ summary?: string, stderr?: string }} result 命令结果。
   * @returns {GitError} 错误。
   */
  function checkoutFailure(result) {
    const summary = typeof result.summary === 'string' && result.summary !== '' ? result.summary : '未知错误'
    return new GitError(
      `切换分支失败：${summary}。若因未提交改动被拒绝，请先「储藏更改（Stash）」或提交后再切换。`,
      { code: 'checkout-failed', summary },
    )
  }

  /**
   * 切到本地分支：优先 `git switch`，失败回退 `git checkout`，都不带 `-f`。
   * @param {string} repository 仓库真实路径。
   * @param {string} branch 本地分支名。
   * @returns {Promise<object>} 执行结果。
   */
  async function switchTo(repository, branch) {
    const switched = await git.safe(repository, ['switch', branch])
    if (switched.ok) return { branch, output: switched.stdout.trim() }
    const fallback = await git.safe(repository, ['checkout', branch])
    if (fallback.ok) return { branch, output: fallback.stdout.trim() }
    throw checkoutFailure(fallback)
  }

  /**
   * 当前未解决的冲突文件。
   * @param {string} repository 仓库真实路径。
   * @returns {Promise<string[]>} 相对路径列表。
   */
  async function conflictPaths(repository) {
    const status = await statusOf(repository)
    return status.changes.filter(entry => entry.status === 'C').map(entry => entry.path)
  }

  /**
   * 按当前策略拉取：默认 `--rebase --autostash`，Merge 策略用 `--no-rebase`。
   * 变基产生冲突时转成带冲突清单的 `rebase-conflict` 错误，调用方据此中止后续推送。
   * @param {string} repository 仓库真实路径。
   * @returns {Promise<{ strategy: 'rebase' | 'merge', output: string }>} 拉取结果。
   */
  async function pullOnce(repository) {
    const strategy = await preferences.getPullStrategy()
    const args = strategy === 'merge'
      ? ['pull', '--no-rebase', '--autostash']
      : ['pull', '--rebase', '--autostash']
    let result = await git.safe(repository, args, { timeoutMs: 300_000 })
    if (!result.ok && strategy === 'merge' && /unknown option.*autostash/i.test(result.stderr ?? '')) {
      result = await git.safe(repository, ['pull', '--no-rebase'], { timeoutMs: 300_000 })
    }
    if (result.ok) return { strategy, output: result.stdout.trim() }
    const rebase = await readRebaseState(repository)
    if (rebase.inProgress) {
      const conflicts = await conflictPaths(repository)
      const shown = conflicts.slice(0, 8).join('、')
      const error = new GitError(
        `拉取时变基冲突，已停止（不会推送）。冲突文件：${shown === '' ? '（详见仓库状态）' : shown}。解决并暂存后点「继续变基」，或点「中止变基」回到拉取前状态。`,
        { code: 'rebase-conflict', summary: result.summary },
      )
      error.conflicts = conflicts
      throw error
    }
    const merge = await readMergeState(repository)
    if (merge.inProgress) {
      const conflicts = await conflictPaths(repository)
      const shown = conflicts.slice(0, 8).join('、')
      const error = new GitError(
        `拉取时合并冲突，已停止（不会推送）。冲突文件：${shown === '' ? '（详见仓库状态）' : shown}。解决冲突后提交，或点「中止合并」回到拉取前状态。`,
        { code: 'merge-conflict', summary: result.summary },
      )
      error.conflicts = conflicts
      throw error
    }
    throw new GitError(result.summary === '' ? '拉取失败' : `拉取失败：${result.summary}`, { code: 'pull-failed' })
  }

  /**
   * 校验并解析一条储藏引用（以当前列表为准，避免索引漂移）。
   * @param {string} repository 仓库真实路径。
   * @param {unknown} index 客户端传入的索引。
   * @returns {Promise<{ index: number, ref: string, timestamp: number, message: string }>} 储藏记录。
   */
  async function resolveStash(repository, index) {
    const parsed = Number(index)
    if (!Number.isInteger(parsed) || parsed < 0) throw new ScopeError('储藏索引非法', 'stash-index-invalid')
    const stashes = await readStashList(git, repository)
    const target = stashes.find(entry => entry.index === parsed)
    if (target === undefined) throw new ScopeError('该条储藏已不存在，请先刷新', 'stash-not-found')
    return target
  }

  /**
   * 应用 / 弹出储藏；冲突时返回带冲突清单的错误，让前端刷新并提示。
   * @param {'apply' | 'pop'} action 动作。
   * @param {{ repo?: unknown, index?: unknown }} input 请求参数。
   * @returns {Promise<object>} 执行结果。
   */
  async function applyStash(action, input) {
    const repository = await locate(input)
    const stash = await resolveStash(repository, input.index)
    const result = await git.safe(repository, ['stash', action, stash.ref], { timeoutMs: 180_000 })
    if (result.ok) {
      return { ref: stash.ref, output: result.stdout.trim(), stashes: await readStashList(git, repository) }
    }
    const label = action === 'pop' ? '弹出' : '应用'
    const status = await statusOf(repository)
    const conflicts = status.changes.filter(entry => entry.status === 'C').map(entry => entry.path)
    if (conflicts.length > 0) {
      const error = new GitError(
        `${label}储藏时发生冲突：${conflicts.slice(0, 8).join('、')}。改动已保留在工作区，解决冲突并暂存后再提交。`,
        { code: 'stash-conflict', summary: result.summary },
      )
      error.conflicts = conflicts
      throw error
    }
    // 工作区对同一文件有未提交改动时，git 会在应用前就拒绝（不是三方冲突）。
    if (/would be overwritten|local changes/i.test(result.stderr ?? '')) {
      throw new GitError(
        `${label}储藏失败：工作区对相关文件还有未提交改动。请先提交或撤销这些改动后重试。`,
        { code: 'stash-blocked', summary: result.summary },
      )
    }
    throw new GitError(`${label}储藏失败：${result.summary}`, { code: 'stash-failed' })
  }

  /** 静默轮询专用的仓库目录发现缓存（60s TTL，上限 64 项；手动刷新/增删目录立即失效）。 */
  const DISCOVERY_CACHE_TTL_MS = 60_000
  const DISCOVERY_CACHE_MAX = 64
  const discoveryCache = new Map()

  function clearDiscoveryCache() {
    discoveryCache.clear()
  }

  async function discoverRepositoriesCached(workspacePath, useCache) {
    const key = pathKey(workspacePath)
    const now = Date.now()
    if (useCache) {
      const hit = discoveryCache.get(key)
      if (hit !== undefined && now < hit.expiresAt) return hit.found
    }
    const found = await discoverRepositories(workspacePath, { maxDepth: config.maxScanDepth })
    if (discoveryCache.size >= DISCOVERY_CACHE_MAX) {
      const oldest = discoveryCache.keys().next().value
      if (oldest !== undefined) discoveryCache.delete(oldest)
    }
    discoveryCache.set(key, { found, expiresAt: now + DISCOVERY_CACHE_TTL_MS })
    return found
  }

  /**
   * 读取单仓库完整状态（按需调用 numstat 与 stash list，避免对干净仓库拉起多余子进程）。
   * - `summaryOnly: true`（面板隐藏时的轻量角标刷新）仅执行 1 次 `git status`，跳过 numstat / stash / 元数据。
   * @param {{ path: string, name: string, primary?: boolean, workspacePath?: string, workspaceTitle?: string, workspaceKind?: string }} repository 仓库描述。
   * @param {{ signal?: AbortSignal, summaryOnly?: boolean }} [options] 选项。
   * @returns {Promise<object>} 完整仓库状态。
   */
  async function readFullRepositoryStatus(repository, options = {}) {
    const signal = options.signal
    if (options.summaryOnly === true) {
      const status = await readRepositoryStatus(git, repository, { signal })
      return {
        ...status,
        ...(repository.workspacePath !== undefined ? { workspacePath: repository.workspacePath } : {}),
        ...(repository.workspaceTitle !== undefined ? { workspaceTitle: repository.workspaceTitle } : {}),
        ...(repository.workspaceKind !== undefined ? { workspaceKind: repository.workspaceKind } : {}),
        rebase: { inProgress: false, conflicts: [] },
        merge: { inProgress: false, conflicts: [] },
        stashes: [],
        summaryOnly: true,
      }
    }
    const [status, metadata] = await Promise.all([
      readRepositoryStatus(git, repository, { signal }),
      readGitMetadata(repository.path),
    ])
    const needStaged = status.staged.length > 0
    const needUnstaged = status.changes.some(entry => entry.status !== 'U')
    const needUntracked = status.changes.some(entry => entry.status === 'U')
    const [numstat, stashes] = await Promise.all([
      needStaged || needUnstaged
        ? readNumstat(git, repository.path, { needUnstaged, needStaged, signal })
        : { unstaged: new Map(), staged: new Map() },
      metadata.hasStash ? readStashList(git, repository.path, { signal }) : [],
      needUntracked ? annotateUntracked(status.changes, repository.path) : Promise.resolve(),
    ])
    for (const entry of status.staged) {
      const counted = numstat.staged.get(entry.path) ?? (entry.origPath === '' ? undefined : numstat.staged.get(entry.origPath))
      if (counted !== undefined) Object.assign(entry, counted)
    }
    for (const entry of status.changes) {
      const counted = numstat.unstaged.get(entry.path)
      if (counted !== undefined) Object.assign(entry, counted)
    }
    const conflicts = status.changes.filter(entry => entry.status === 'C').map(entry => entry.path)
    return {
      ...status,
      ...(repository.workspacePath !== undefined ? { workspacePath: repository.workspacePath } : {}),
      ...(repository.workspaceTitle !== undefined ? { workspaceTitle: repository.workspaceTitle } : {}),
      ...(repository.workspaceKind !== undefined ? { workspaceKind: repository.workspaceKind } : {}),
      rebase: { inProgress: metadata.rebase.inProgress, conflicts },
      merge: { inProgress: metadata.merge.inProgress, conflicts },
      stashes,
    }
  }

  return {
    /**
     * 面板初始化：扫描范围、默认视图、模型与限制。
     * @returns {Promise<object>} 初始化数据。
     */
    async bootstrap() {
      const scopes = await directories.list()
      return {
        scopes,
        defaultScope: ALL_SCOPES,
        pullStrategy: await preferences.getPullStrategy(),
        editor: await preferences.getEditor(),
        editors: await detectEditors(),
        // DSH 自带的桌面打开服务（官方「在文件夹显示 / 打开方式」那套）是否可用。
        desktop: desktop.available(),
        hasModel: ctx.get('llm') !== undefined,
        limits: { maxDiffChars: config.messageMaxDiffChars, pollIntervalMs: config.pollIntervalMs, maxScanDepth: config.maxScanDepth },
        store: directories.storePath(),
      }
    },

    /**
     * 扫描一个范围（默认全部工作区）内的全部 Git 仓库。
     * @param {{ scope?: unknown }} input 请求参数。
     * @returns {Promise<object>} 扫描结果。
     */
    async status(input, context = {}) {
      const allScopes = await directories.list()
      const requested = typeof input.scope === 'string' && input.scope.length > 0 ? input.scope : ALL_SCOPES
      const selected = requested === ALL_SCOPES ? allScopes : allScopes.filter(entry => entry.id === requested)
      if (selected.length === 0) throw new ScopeError('未知的扫描范围', 'scope-unknown')
      const useDiscoveryCache = input.useDiscoveryCache === true
      const summaryOnly = input.summaryOnly === true
      const signal = context?.signal

      const scanned = []
      const missing = []
      const repositories = []
      const seen = new Set()
      // 扫描工作区目录时也限制并发，避免十几个工作区同时 readdir。
      const limit = Math.max(1, config.maxConcurrency ?? 6)
      const perScope = await mapLimit(selected, limit, async entry => {
        const stats = await fs.stat(entry.path).catch(() => null)
        if (stats === null || !stats.isDirectory()) return { entry, missing: true, found: [] }
        return { entry, missing: false, found: await discoverRepositoriesCached(entry.path, useDiscoveryCache) }
      })
      for (const result of perScope) {
        if (result.missing) {
          missing.push({ title: result.entry.title, path: result.entry.path })
          continue
        }
        scanned.push(result.entry)
        for (const repository of result.found) {
          const key = pathKey(repository.path)
          if (seen.has(key)) continue
          seen.add(key)
          repositories.push({
            ...repository,
            workspacePath: result.entry.path,
            workspaceTitle: result.entry.title,
            workspaceKind: result.entry.kind,
          })
        }
      }

      const statuses = await mapLimit(repositories, limit, async repository => {
        try {
          return await readFullRepositoryStatus(repository, { signal, summaryOnly })
        } catch (error) {
          return {
            name: repository.name,
            path: repository.path,
            primary: repository.primary,
            workspacePath: repository.workspacePath,
            workspaceTitle: repository.workspaceTitle,
            workspaceKind: repository.workspaceKind,
            branch: '—',
            detached: false,
            upstream: null,
            ahead: 0,
            behind: 0,
            staged: [],
            changes: [],
            total: 0,
            rebase: { inProgress: false, conflicts: [] },
            merge: { inProgress: false, conflicts: [] },
            stashes: [],
            error: error instanceof Error ? error.message : String(error),
          }
        }
      })

      return {
        scope: requested,
        scopes: allScopes,
        scanned,
        missing,
        repositories: statuses,
        total: statuses.reduce((sum, item) => sum + (item.total ?? 0), 0),
        ...(summaryOnly ? { summaryOnly: true } : {}),
      }
    },

    /**
     * 增量读取单个仓库的完整状态（供单仓库写操作后快速刷新，避免全工作区重扫）。
     * @param {{ repo?: unknown }} input 请求参数。
     * @param {{ signal?: AbortSignal }} [context] 请求上下文。
     * @returns {Promise<{ repository: object }>} 单仓库状态。
     */
    async repoStatus(input, context = {}) {
      const repository = await locate(input)
      const fullStatus = await readFullRepositoryStatus({
        path: repository,
        name: path.basename(repository) || repository,
        primary: false,
      }, { signal: context?.signal })
      return { repository: fullStatus }
    },

    /**
     * 手动添加一个扫描目录（持久化到插件数据目录）。
     * @param {{ path?: unknown }} input 请求参数。
     * @returns {Promise<object>} 更新后的范围。
     */
    async addDirectory(input) {
      const scopes = await directories.add(input.path)
      clearDiscoveryCache()
      return { scopes }
    },

    /**
     * 移除一个手动添加的扫描目录。
     * @param {{ id?: unknown }} input 请求参数。
     * @returns {Promise<object>} 更新后的范围。
     */
    async removeDirectory(input) {
      const scopes = await directories.remove(input.id)
      clearDiscoveryCache()
      return { scopes }
    },

    /**
     * 生成单文件 diff。
     * @param {{ repo?: unknown, path?: unknown, staged?: unknown }} input 请求参数。
     * @param {{ signal?: AbortSignal }} [context] 请求上下文。
     * @returns {Promise<object>} diff 结果。
     */
    async diff(input, context = {}) {
      const repository = await locate(input)
      const file = await scope.resolveRepositoryPath(repository, input.path)
      const result = await buildFileDiff(git, repository, file.relative, {
        staged: input.staged === true,
        absolutePath: file.absolute,
        signal: context?.signal,
      })
      // 只有「工作区 / 已暂存」且未截断的文本差异支持 Hunk 与行级操作（截断补丁防行号错位）。
      const patchable = result.isUntracked !== true && result.binary !== true && result.truncated !== true && /^@@ /m.test(result.text)
      return { ...result, path: file.relative, staged: input.staged === true, patchable }
    },

    /**
     * 部分暂存：按 hunk 或选中行构造补丁并通过 stdin 交给 git apply。
     * @param {{ repo?: unknown, path?: unknown, staged?: unknown, hunkIndex?: unknown, hunkHeader?: unknown, lines?: unknown, action?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async applyPatch(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const file = await scope.resolveRepositoryPath(repository, input.path)
        const action = input.action === 'unstage' ? 'unstage' : (input.action === 'discard' ? 'discard' : 'stage')
        const reverseView = action === 'unstage'
        const diff = await git.safe(repository, [
          'diff',
          ...(reverseView ? ['--cached'] : []),
          '--no-color',
          '--no-ext-diff',
          '--unified=3',
          '--',
          file.relative,
        ])
        if (!diff.ok) throw new GitError(diff.summary === '' ? '读取差异失败' : `读取差异失败：${diff.summary}`, { code: 'diff-failed' })
        const parsed = splitDiff(diff.stdout)
        if (parsed.hunks.length === 0) {
          throw new ScopeError('该文件没有可操作的文本差异（可能是未跟踪或二进制文件）', 'patch-unavailable')
        }
        const hunkIndex = Number(input.hunkIndex)
        if (!Number.isInteger(hunkIndex) || hunkIndex < 0) throw new ScopeError('代码块序号非法', 'patch-invalid')
        const expected = typeof input.hunkHeader === 'string' ? input.hunkHeader.trim() : ''
        const target = parsed.hunks[hunkIndex]
        if (target === undefined || (expected !== '' && target.header.trim() !== expected)) {
          throw new GitError('Diff 已发生变化，请刷新后重试', { code: 'patch-stale' })
        }
        const selected = Array.isArray(input.lines)
          ? [...new Set(input.lines.map(Number).filter(value => Number.isInteger(value) && value >= 0))]
          : []
        const patch = selected.length > 0
          ? buildLinesPatch(parsed, hunkIndex, selected, { reverse: reverseView })
          : buildHunkPatch(parsed, hunkIndex)
        const result = await runApplyPatch(git, repository, patch.text, { action, lines: selected.length > 0 })
        return { ...result, action, path: file.relative, hunkIndex, lines: selected }
      })
    },

    /**
     * 在系统文件管理器中定位文件。
     * @param {{ repo?: unknown, path?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async revealFile(input) {
      const repository = await locate(input)
      const file = await scope.resolveRepositoryPath(repository, input.path)
      const result = await desktop.reveal(file.absolute)
      if (result.ok !== true) {
        throw new GitError(
          `无法在文件管理器中定位：${result.reason ?? '未知原因'}（${file.absolute}）`,
          { code: 'reveal-failed', summary: result.reason ?? '' },
        )
      }
      return { ok: true, via: result.via, path: file.relative, absolutePath: file.absolute }
    },

    /**
     * 列出该文件在系统里的「打开方式」（DSH 官方 desktopFiles 的应用列表，含图标）。
     * @param {{ repo?: unknown, path?: unknown }} input 请求参数。
     * @returns {Promise<object>} 应用列表与桌面服务可用性。
     */
    async fileApplications(input) {
      const repository = await locate(input)
      const file = await scope.resolveRepositoryPath(repository, input.path)
      const applications = await desktop.applications(file.absolute)
      return {
        applications,
        desktopAvailable: desktop.available(),
        path: file.relative,
        absolutePath: file.absolute,
      }
    },

    /**
     * 用外部编辑器打开文件。
     *
     * 传入官方 `application` id 时直接交给系统关联；`system` 偏好同样走系统默认程序；
     * 指定 Cursor / VS Code 时用本插件的白名单解析，找不到就报错、绝不静默回退。
     * @param {{ repo?: unknown, path?: unknown, editor?: unknown, application?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async openFileInEditor(input) {
      const repository = await locate(input)
      const file = await scope.resolveRepositoryPath(repository, input.path)
      // 前端每次调用都显式带上当前偏好；缺省时才回落到持久化值，避免用旧缓存。
      const stored = await preferences.getEditor()
      const application = typeof input.application === 'string' && input.application !== '' ? input.application : null
      try {
        if (application !== null) {
          const result = await desktop.open(file.absolute, application)
          return { ...result, preference: 'system', application, path: file.relative, absolutePath: file.absolute }
        }
        const requested = typeof input.editor === 'string' && EDITOR_PREFERENCES.includes(input.editor)
          ? input.editor
          : stored
        // `system` 交给 DSH 官方实现，行为与「用系统默认程序打开」一致。
        if (requested === 'system' && desktop.available()) {
          const result = await desktop.open(file.absolute)
          return { ...result, preference: requested, path: file.relative, absolutePath: file.absolute }
        }
        const result = await openInEditor(file.absolute, requested)
        return { ...result, preference: requested, path: file.relative, absolutePath: file.absolute }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
          ? error.code
          : 'editor-failed'
        throw new GitError(message, { code })
      }
    },

    /**
     * 往仓库根目录的 .gitignore 追加规则。
     * @param {{ repo?: unknown, path?: unknown, mode?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async addToGitignore(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const file = await scope.resolveRepositoryPath(repository, input.path)
        const mode = input.mode === 'extension' ? 'extension' : 'file'
        const result = await addIgnoreRule(repository, file.relative, mode)
        // .gitignore 只对未跟踪文件生效：用 ls-files 判断该路径是否已在版本控制里。
        const trackedResult = await git.safe(repository, ['ls-files', '--error-unmatch', '--', file.relative])
        const tracked = trackedResult.ok
        return { ...result, mode, path: file.relative, tracked }
      })
    },

    /**
     * 保存外部编辑器偏好。
     * @param {{ editor?: unknown }} input 请求参数。
     * @returns {Promise<{ editor: string }>} 保存后的偏好。
     */
    async setEditor(input) {
      const editor = await preferences.setEditor(input.editor)
      return { editor }
    },

    /**
     * 暂存指定文件。
     * @param {{ repo?: unknown, paths?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async stage(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const files = await scope.resolveRepositoryPaths(repository, input.paths)
        await git.run(repository, ['add', '-A', '--', ...files.map(file => file.relative)], { fallbackMessage: '暂存失败' })
        return { staged: files.map(file => file.relative) }
      })
    },

    /**
     * 暂存全部改动。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async stageAll(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        await git.run(repository, ['add', '-A'], { fallbackMessage: '暂存全部失败' })
        return { ok: true }
      })
    },

    /**
     * 取消暂存指定文件。
     * @param {{ repo?: unknown, paths?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async unstage(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const files = await scope.resolveRepositoryPaths(repository, input.paths)
        const paths = files.map(file => file.relative)
        await unstagePaths(repository, paths)
        return { unstaged: paths }
      })
    },

    /**
     * 取消暂存全部改动。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async unstageAll(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const result = await git.safe(repository, ['restore', '--staged', '--', '.'])
        if (result.ok) return { ok: true }
        if (await hasHead(repository)) {
          const reset = await git.safe(repository, ['reset', 'HEAD', '--', '.'])
          if (reset.ok) return { ok: true }
          await git.run(repository, ['reset', 'HEAD'], { fallbackMessage: '取消暂存失败' })
          return { ok: true }
        }
        await git.run(repository, ['rm', '--cached', '-r', '-f', '--', '.'], { fallbackMessage: '取消暂存失败' })
        return { ok: true }
      })
    },

    /**
     * 丢弃指定文件的改动（不可逆，调用前必须由前端二次确认）。
     * - `staged: false`（默认）：仅丢弃工作区修改，绝不清空 MM 文件的暂存区改动；
     * - `staged: true`（或文件仅存在于暂存区）：正确处理已暂存新建（A）与重命名（R）文件。
     * @param {{ repo?: unknown, paths?: unknown, staged?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async discard(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const status = await statusOf(repository)
        const files = await scope.resolveRepositoryPaths(repository, input.paths)
        const stagedByPath = new Map(status.staged.map(entry => [entry.path, entry]))
        const changesByPath = new Map(status.changes.map(entry => [entry.path, entry]))
        const repoHasHead = await hasHead(repository)
        const discardStagedRequested = input.staged === true
        const discarded = []

        /**
         * 清理未跟踪 / 新建文件：严禁操作仓库根目录；优先尝试系统回收站，不可用时回退 git clean -fd。
         * @param {{ absolute: string, relative: string }} target 目标文件。
         * @param {boolean} allowForceFallback 是否在 clean 失败时回退 fs.rm。
         */
        const removeUntrackedTarget = async (target, allowForceFallback) => {
          if (pathKey(target.absolute) === pathKey(repository)) {
            throw new ScopeError('拒绝删除仓库根目录', 'path-out-of-scope')
          }
          const trashed = await trashPath(target.absolute)
          if (trashed.ok) return
          const cleaned = await git.safe(repository, ['clean', '-fd', '--', target.relative])
          if (cleaned.ok) return
          const stillExists = await fs.lstat(target.absolute).then(() => true, () => false)
          if (!stillExists) return
          if (allowForceFallback) {
            await fs.rm(target.absolute, { recursive: true, force: true }).catch(() => {})
            return
          }
          throw new GitError(
            cleaned.summary === '' ? '清理未跟踪文件失败' : `清理未跟踪文件失败：${cleaned.summary}`,
            { code: 'git-failed', summary: cleaned.summary },
          )
        }

        for (const file of files) {
          const stagedEntry = stagedByPath.get(file.relative)
          const changesEntry = changesByPath.get(file.relative)

          if (!discardStagedRequested && changesEntry !== undefined) {
            // 仅丢弃工作区更改：不动暂存区（保护 MM 文件的暂存内容）。
            if (changesEntry.status === 'U') {
              await removeUntrackedTarget(file, false)
            } else {
              await restoreWorktree(repository, file.relative)
            }
            discarded.push(file.relative)
            continue
          }

          // 丢弃暂存区更改，或该文件仅存在于暂存区。
          if (stagedEntry?.status === 'A') {
            await git.run(repository, ['rm', '-f', '--cached', '--', file.relative], { fallbackMessage: '取消暂存失败' })
            await removeUntrackedTarget(file, true)
            discarded.push(file.relative)
            continue
          }

          if (stagedEntry?.status === 'R' && typeof stagedEntry.origPath === 'string' && stagedEntry.origPath !== '') {
            const origFile = await scope.resolveRepositoryPath(repository, stagedEntry.origPath)
            await unstagePaths(repository, [file.relative, origFile.relative])
            if (repoHasHead) await restoreWorktree(repository, origFile.relative)
            await removeUntrackedTarget(file, true)
            discarded.push(file.relative)
            continue
          }

          if (stagedEntry !== undefined) {
            await unstagePaths(repository, [file.relative])
          }
          if (changesEntry?.status === 'U' || !repoHasHead) {
            await removeUntrackedTarget(file, false)
          } else {
            await restoreWorktree(repository, file.relative)
          }
          discarded.push(file.relative)
        }
        return { discarded }
      })
    },

    /**
     * 提交。
     * @param {{ repo?: unknown, message?: unknown, amend?: unknown, stageAll?: unknown }} input 请求参数。
     * @returns {Promise<object>} 提交结果。
     */
    async commit(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const message = typeof input.message === 'string' ? input.message.trim() : ''
        if (message === '') throw new ScopeError('提交信息不能为空', 'message-required')
        if (input.stageAll === true) await git.run(repository, ['add', '-A'], { fallbackMessage: '暂存全部失败' })
        const args = input.amend === true ? ['commit', '--amend', '-F', '-'] : ['commit', '-F', '-']
        const result = await git.applyInput(repository, args, message, { timeoutMs: 180_000 })
        if (!result.ok) {
          throw new GitError(
            result.summary === '' ? '提交失败' : `提交失败：${result.summary}`,
            { code: 'git-failed', args, stdout: result.stdout, stderr: result.stderr, summary: result.summary },
          )
        }
        return { output: result.stdout.trim() }
      })
    },

    /**
     * 拉取：按当前策略执行 `pull --rebase --autostash`（或 Merge 策略的 `--no-rebase`）。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async pull(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const { strategy, output } = await pullOnce(repository)
        return { strategy, output }
      })
    },

    /**
     * 抓取远端引用。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async fetch(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const output = await git.run(repository, ['fetch', '--all', '--prune'], { timeoutMs: 300_000, fallbackMessage: 'Fetch 失败' })
        return { output: output.trim() }
      })
    },

    /**
     * 推送（无上游时自动建立跟踪）。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async push(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => ({ output: await pushOnce(repository) }))
    },

    /**
     * 同步：先拉取（rebase/autostash），成功后才推送；拉取冲突时不会执行推送。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async sync(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const upstream = await git.safe(repository, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
        if (!upstream.ok) {
          const pushOutput = await pushOnce(repository)
          return { strategy: await preferences.getPullStrategy(), output: pushOutput }
        }
        const pulled = await pullOnce(repository)
        const pushOutput = await pushOnce(repository)
        return { strategy: pulled.strategy, output: `${pulled.output}\n${pushOutput}`.trim() }
      })
    },

    /**
     * 继续变基：解决冲突并暂存后执行 `git rebase --continue`。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async rebaseContinue(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const state = await readRebaseState(repository)
        if (!state.inProgress) throw new ScopeError('当前仓库没有进行中的变基', 'no-rebase-in-progress')
        // GIT_EDITOR/GIT_SEQUENCE_EDITOR 置 true：不打开编辑器、不等待交互输入。
        const result = await git.safe(repository, ['rebase', '--continue'], {
          timeoutMs: 180_000,
          env: { GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' },
        })
        if (result.ok) return { output: result.stdout.trim() }
        const after = await readRebaseState(repository)
        const conflicts = await conflictPaths(repository)
        if (after.inProgress && conflicts.length > 0) {
          const error = new GitError(
            `仍有未解决的冲突：${conflicts.slice(0, 8).join('、')}。解决并暂存后再点「继续变基」。`,
            { code: 'rebase-conflict', summary: result.summary },
          )
          error.conflicts = conflicts
          throw error
        }
        throw new GitError(result.summary === '' ? '继续变基失败' : `继续变基失败：${result.summary}`, { code: 'rebase-failed' })
      })
    },

    /**
     * 中止变基：{@link rebaseAbort} 由前端二次确认后调用，回到拉取前状态。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async rebaseAbort(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const state = await readRebaseState(repository)
        if (!state.inProgress) return { aborted: false }
        await git.run(repository, ['rebase', '--abort'], { timeoutMs: 120_000, fallbackMessage: '中止变基失败' })
        return { aborted: true }
      })
    },

    /**
     * 中止合并：由前端二次确认后调用 `git merge --abort`，回到拉取前状态。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async mergeAbort(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const state = await readMergeState(repository)
        if (!state.inProgress) return { aborted: false }
        await git.run(repository, ['merge', '--abort'], { timeoutMs: 120_000, fallbackMessage: '中止合并失败' })
        return { aborted: true }
      })
    },

    /**
     * 保存拉取策略（rebase / merge）。
     * @param {{ strategy?: unknown }} input 请求参数。
     * @returns {Promise<{ pullStrategy: string }>} 保存后的策略。
     */
    async setPullStrategy(input) {
      const strategy = await preferences.setPullStrategy(input.strategy)
      return { pullStrategy: strategy }
    },

    /**
     * 列出本地与远程分支（含当前分支与游离状态）。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 分支列表。
     */
    async branches(input, context = {}) {
      const repository = await locate(input)
      const signal = context?.signal
      const [head, rebase] = await Promise.all([
        readHeadRef(git, repository, { signal }),
        readRebaseState(repository),
      ])
      const branches = await readBranches(git, repository, head.branch, { signal })
      return {
        current: head.branch,
        detached: head.detached,
        oid: head.oid,
        rebaseInProgress: rebase.inProgress,
        ...branches,
      }
    },

    /**
     * 切换分支：本地分支直接切换；远程分支在本地无同名时用 `--track` 建立跟踪分支。
     * 使用 `git show-ref --verify --quiet` 直接核验引用，避免先跑全量 status 与 for-each-ref。
     * @param {{ repo?: unknown, branch?: unknown, remote?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async checkout(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const rebase = await readRebaseState(repository)
        if (rebase.inProgress) throw new GitError('仓库正在变基中，请先完成或中止变基再切换分支', { code: 'rebase-in-progress' })
        const branch = typeof input.branch === 'string' ? input.branch.trim() : ''
        if (branch === '') throw new ScopeError('缺少分支名', 'branch-required')
        if (branch.startsWith('-') || branch.includes('..') || branch.includes('@{') || /[\s\x00-\x1f\x7f]/u.test(branch)) {
          throw new ScopeError('分支名格式非法', 'branch-invalid')
        }
        const isRemote = input.remote === true

        if (isRemote) {
          const remoteRef = await git.safe(repository, ['show-ref', '--verify', '--quiet', `refs/remotes/${branch}`])
          if (!remoteRef.ok) throw new ScopeError('远程分支不存在', 'branch-not-found')
          const shortName = branch.includes('/') ? branch.slice(branch.indexOf('/') + 1) : branch
          if (shortName === '' || shortName.startsWith('-')) {
            throw new ScopeError('分支名格式非法', 'branch-invalid')
          }
          const localRef = await git.safe(repository, ['show-ref', '--verify', '--quiet', `refs/heads/${shortName}`])
          if (localRef.ok) {
            // 本地已有同名分支：直接切过去，不覆盖、不强制。
            return switchTo(repository, shortName)
          }
          const fullRemoteRef = `refs/remotes/${branch}`
          let tracked = await git.safe(repository, ['switch', '-c', shortName, '--track', fullRemoteRef])
          if (!tracked.ok) {
            tracked = await git.safe(repository, ['checkout', '-b', shortName, '--track', fullRemoteRef])
          }
          if (tracked.ok) return { branch: shortName, tracking: branch, output: tracked.stdout.trim() }
          throw checkoutFailure(tracked)
        }

        const localRef = await git.safe(repository, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])
        if (!localRef.ok) throw new ScopeError('本地分支不存在', 'branch-not-found')
        return switchTo(repository, branch)
      })
    },

    /**
     * 基于当前 HEAD 新建并切换分支。
     * @param {{ repo?: unknown, branch?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async createBranch(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const rebase = await readRebaseState(repository)
        if (rebase.inProgress) throw new GitError('仓库正在变基中，请先完成或中止变基再新建分支', { code: 'rebase-in-progress' })
        const name = await assertBranchName(git, repository, input.branch)
        const created = await git.safe(repository, ['checkout', '-b', name])
        if (created.ok) return { branch: name, output: created.stdout.trim() }
        throw checkoutFailure(created)
      })
    },

    /**
     * 读取提交历史（隐藏 Merge 由宿主端决定，分页保证条数准确）。
     * @param {{ repo?: unknown, limit?: unknown, skip?: unknown, includeMerges?: unknown, query?: unknown }} input 请求参数。
     * @returns {Promise<object>} 一页提交。
     */
    async history(input, context = {}) {
      const repository = await locate(input)
      const signal = context?.signal
      const [head, page] = await Promise.all([
        readHeadRef(git, repository, { signal }),
        readHistory(git, repository, {
          limit: Number(input.limit ?? 30),
          skip: Number(input.skip ?? 0),
          includeMerges: input.includeMerges === true,
          query: typeof input.query === 'string' ? input.query : '',
          signal,
        }),
      ])
      return { ...page, branch: head.branch, detached: head.detached, oid: head.oid }
    },

    /**
     * 读取某次提交的文件清单。
     * @param {{ repo?: unknown, commit?: unknown, isMerge?: unknown }} input 请求参数。
     * @param {{ signal?: AbortSignal }} [context] 请求上下文。
     * @returns {Promise<object>} 文件清单。
     */
    async commitFiles(input, context = {}) {
      const repository = await locate(input)
      return readCommitFiles(git, repository, { commit: input.commit, isMerge: input.isMerge === true, signal: context?.signal })
    },

    /**
     * 读取某次提交中某个文件的补丁（只读）。
     * @param {{ repo?: unknown, commit?: unknown, path?: unknown, isMerge?: unknown }} input 请求参数。
     * @param {{ signal?: AbortSignal }} [context] 请求上下文。
     * @returns {Promise<object>} 补丁内容。
     */
    async commitDiff(input, context = {}) {
      const repository = await locate(input)
      const file = await scope.resolveRepositoryPath(repository, input.path)
      return readCommitFileDiff(git, repository, { commit: input.commit, path: file.relative, isMerge: input.isMerge === true, signal: context?.signal })
    },

    /**
     * 撤销上次提交：`git reset --soft HEAD~1`，改动保留在暂存区。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async undoCommit(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const rebase = await readRebaseState(repository)
        if (rebase.inProgress) throw new GitError('仓库正在变基中，请先完成或中止变基再撤销提交', { code: 'rebase-in-progress' })
        const parent = await git.safe(repository, ['rev-parse', '--verify', 'HEAD~1'])
        if (!parent.ok) {
          throw new GitError('当前仓库只有一条初始提交，无法撤销（HEAD~1 不存在）', { code: 'undo-unavailable' })
        }
        const status = await statusOf(repository)
        const output = await git.run(repository, ['reset', '--soft', 'HEAD~1'], { fallbackMessage: '撤销上次提交失败' })
        return { output: output.trim(), branch: status.branch, wasPushed: (status.ahead ?? 0) === 0 }
      })
    },

    /**
     * 让模型根据改动生成提交信息（只返回文本，不提交）。
     * @param {{ repo?: unknown }} input 请求参数。
     * @returns {Promise<object>} 生成结果。
     */
    async generateMessage(input, context = {}) {
      const repository = await locate(input)
      const signal = context?.signal
      const status = await readRepositoryStatus(git, { path: repository, name: path.basename(repository) || repository, primary: false }, { signal })
      const hasStaged = status.staged.length > 0
      const diffArgs = hasStaged
        ? ['diff', '--cached', '--no-color', '--no-ext-diff']
        : ['diff', '--no-color', '--no-ext-diff']
      const diffResult = typeof git.streamHead === 'function'
        ? await git.streamHead(repository, diffArgs, { maxChars: MODEL_DIFF_LIMIT + 1024, signal })
        : await git.safe(repository, diffArgs, { signal })
      if (!diffResult.ok) throw new GitError(diffResult.summary === '' ? '读取 diff 失败' : diffResult.summary, { code: 'diff-failed' })
      const diffText = diffResult.stdout.length > MODEL_DIFF_LIMIT ? diffResult.stdout.slice(0, MODEL_DIFF_LIMIT) : diffResult.stdout
      return generator({
        repositoryName: repository.split(/[\\/]/).pop() ?? repository,
        branch: status.branch,
        stagedFiles: status.staged.map(entry => entry.path),
        changedFiles: status.changes.filter(entry => entry.status !== 'U').map(entry => entry.path),
        untrackedFiles: status.changes.filter(entry => entry.status === 'U').map(entry => entry.path),
        diffText,
        hasStaged,
      })
    },

    /**
     * 储藏当前改动。
     * @param {{ repo?: unknown, message?: unknown, includeUntracked?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async stashPush(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const message = typeof input.message === 'string' ? input.message.trim() : ''
        // 未显式传入时默认包含未跟踪文件。
        const includeUntracked = input.includeUntracked !== false
        const args = ['stash', 'push']
        if (includeUntracked) args.push('-u')
        if (message !== '') args.push('-m', message)
        const output = await git.run(repository, args, { timeoutMs: 180_000, fallbackMessage: '储藏失败' })
        const stashes = await readStashList(git, repository)
        return { output: output.trim(), stashes }
      })
    },

    /**
     * 读取一条储藏的完整补丁。
     * @param {{ repo?: unknown, index?: unknown }} input 请求参数。
     * @returns {Promise<object>} 补丁内容。
     */
    async stashDiff(input, context = {}) {
      const repository = await locate(input)
      const stash = await resolveStash(repository, input.index)
      const diff = await readStashDiff(git, repository, stash.ref, { signal: context?.signal })
      return { ...diff, ref: stash.ref, message: stash.message, timestamp: stash.timestamp, index: stash.index }
    },

    /**
     * 应用储藏（保留记录）。
     * @param {{ repo?: unknown, index?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async stashApply(input) {
      const repository = await locate(input)
      return withRepoLock(repository, () => applyStash('apply', input))
    },

    /**
     * 弹出储藏（应用后移除该条记录）。
     * @param {{ repo?: unknown, index?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async stashPop(input) {
      const repository = await locate(input)
      return withRepoLock(repository, () => applyStash('pop', input))
    },

    /**
     * 删除一条储藏（前端负责二次确认）。
     * @param {{ repo?: unknown, index?: unknown }} input 请求参数。
     * @returns {Promise<object>} 执行结果。
     */
    async stashDrop(input) {
      const repository = await locate(input)
      return withRepoLock(repository, async () => {
        const stash = await resolveStash(repository, input.index)
        await git.run(repository, ['stash', 'drop', stash.ref], { timeoutMs: 120_000, fallbackMessage: '删除储藏失败' })
        const stashes = await readStashList(git, repository)
        return { dropped: stash.ref, stashes }
      })
    },
  }
}
