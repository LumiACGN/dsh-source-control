/**
 * 多仓库发现与状态解析。
 *
 * 发现规则：工作区根目录本身是仓库时按单仓库处理；否则向下最多扫两层，
 * 跳过依赖/构建产物等常见目录，遇到仓库后不再深入其内部。
 * 状态解析使用 `git status --porcelain=v2 -z`，对中文路径、重命名、空格均安全。
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { ScopeError } from './scope.js'

/** 扫描时跳过的目录名（全小写，比较时忽略大小写）。 */
const SKIPPED_DIRECTORIES = new Set([
  'node_modules', '.git', 'dist', 'vendor', 'build', 'out', 'target',
  'coverage', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.parcel-cache',
  '.venv', 'venv', 'env', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.idea', '.vscode', '.gradle', 'obj', 'bin', 'pods', '.dart_tool', '.terraform',
])

/** 单个工作区最多返回的仓库数，防止异常目录拖慢面板。 */
const MAX_REPOSITORIES = 64

/**
 * 判断目录是否是一个 Git 仓库（`.git` 可以是目录，也可以是 worktree 文件）。
 * @param {string} directory 目录。
 * @returns {Promise<boolean>} 是否为仓库。
 */
async function hasGitDirectory(directory) {
  const stats = await fs.stat(path.join(directory, '.git')).catch(() => null)
  return stats !== null
}

/**
 * 解析仓库的 git 目录（兼容 worktree 的 `.git` 文件写法）。
 * @param {string} repository 仓库工作区路径。
 * @returns {Promise<string | null>} git 目录绝对路径。
 */
export async function resolveGitDirectory(repository) {
  const entry = path.join(repository, '.git')
  const stats = await fs.stat(entry).catch(() => null)
  if (stats === null) return null
  if (stats.isDirectory()) return entry
  const text = await fs.readFile(entry, 'utf8').catch(() => '')
  const match = /^gitdir:\s*(.+)$/m.exec(text)
  if (match === null) return null
  const target = match[1].trim()
  return path.isAbsolute(target) ? target : path.resolve(repository, target)
}

/**
 * 解析仓库的公共 git 目录（worktree 会通过 `commondir` 共享 refs 与 stash）。
 * @param {string} repository 仓库工作区路径。
 * @returns {Promise<string | null>} 公共 git 目录绝对路径。
 */
export async function resolveCommonGitDirectory(repository) {
  const gitDirectory = await resolveGitDirectory(repository)
  if (gitDirectory === null) return null
  const common = await fs.readFile(path.join(gitDirectory, 'commondir'), 'utf8').catch(() => '')
  const trimmed = common.trim()
  if (trimmed === '') return gitDirectory
  return path.isAbsolute(trimmed) ? trimmed : path.resolve(gitDirectory, trimmed)
}

/**
 * 快速探测仓库是否存在储藏记录（避免对无储藏仓库每次拉起 `git stash list` 子进程）。
 * @param {string} repository 仓库工作区路径。
 * @returns {Promise<boolean>} 是否可能存在储藏记录。
 */
export async function hasStashEntries(repository) {
  const commonDir = await resolveCommonGitDirectory(repository)
  if (commonDir === null) return true
  const checks = await Promise.all([
    fs.stat(path.join(commonDir, 'reftable')).then(() => true, () => false),
    fs.stat(path.join(commonDir, 'refs', 'stash')).then(() => true, () => false),
    fs.stat(path.join(commonDir, 'logs', 'refs', 'stash')).then(() => true, () => false),
  ])
  return checks.some(Boolean)
}

/**
 * 读取仓库是否处于变基中（`.git/rebase-merge` 或 `.git/rebase-apply`）。
 * @param {string} repository 仓库工作区路径。
 * @returns {Promise<{ inProgress: boolean, kind: 'merge' | 'apply' | null }>} 状态。
 */
export async function readRebaseState(repository) {
  const gitDirectory = await resolveGitDirectory(repository)
  if (gitDirectory === null) return { inProgress: false, kind: null }
  const merge = await fs.stat(path.join(gitDirectory, 'rebase-merge')).then(() => true, () => false)
  if (merge) return { inProgress: true, kind: 'merge' }
  const apply = await fs.stat(path.join(gitDirectory, 'rebase-apply')).then(() => true, () => false)
  if (apply) return { inProgress: true, kind: 'apply' }
  return { inProgress: false, kind: null }
}

/**
 * 读取仓库是否处于合并中（`.git/MERGE_HEAD`）。
 * @param {string} repository 仓库工作区路径。
 * @returns {Promise<{ inProgress: boolean }>} 状态。
 */
export async function readMergeState(repository) {
  const gitDirectory = await resolveGitDirectory(repository)
  if (gitDirectory === null) return { inProgress: false }
  const merging = await fs.stat(path.join(gitDirectory, 'MERGE_HEAD')).then(() => true, () => false)
  return { inProgress: merging }
}

/**
 * 扫描工作区内的 Git 仓库。
 * @param {string} workspaceRoot 已校验的工作区真实路径。
 * @param {{ maxDepth?: number }} [options] 扫描选项。
 * @returns {Promise<{ path: string, name: string, primary: boolean }[]>} 按名称排序的仓库。
 */
export async function discoverRepositories(workspaceRoot, options = {}) {
  const maxDepth = options.maxDepth ?? 2
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const found = []

  if (await hasGitDirectory(workspaceRoot)) {
    const name = path.basename(workspaceRoot) || workspaceRoot
    return [{ path: workspaceRoot, name, primary: true }]
  }

  /**
   * 逐层扫描。
   * @param {string} directory 当前目录。
   * @param {number} depth 当前深度（工作区根为 0）。
   */
  async function walk(directory, depth) {
    if (depth >= maxDepth || found.length >= MAX_REPOSITORIES) return
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => [])
    const directories = entries
      .filter(entry => entry.isDirectory() && !entry.isSymbolicLink())
      .filter(entry => !entry.name.startsWith('.') && !SKIPPED_DIRECTORIES.has(entry.name.toLowerCase()))
      .sort((left, right) => collator.compare(left.name, right.name))
    for (const entry of directories) {
      const child = path.join(directory, entry.name)
      if (await hasGitDirectory(child)) {
        found.push({ path: child, name: entry.name, primary: false })
        if (found.length >= MAX_REPOSITORIES) return
        continue
      }
      await walk(child, depth + 1)
    }
  }

  await walk(workspaceRoot, 0)
  return found.sort((left, right) => collator.compare(left.name, right.name))
}

/**
 * 把 porcelain v2 的状态字符映射为面板使用的单字母标记。
 * @param {string} character 状态字符。
 * @returns {string} 展示用标记。
 */
function statusLetter(character) {
  switch (character) {
    case 'A': return 'A'
    case 'C': return 'A'
    case 'D': return 'D'
    case 'R': return 'R'
    case 'M': return 'M'
    case 'T': return 'M'
    case 'U': return 'C'
    default: return 'M'
  }
}

/**
 * 解析 `git status --porcelain=v2 -z --branch` 输出。
 * @param {string} text 命令输出。
 * @returns {{ branch: string, detached: boolean, upstream: string | null, ahead: number, behind: number, staged: object[], changes: object[] }} 解析结果。
 */
function parsePorcelainV2(text) {
  const records = text.split('\0')
  let branch = ''
  let detached = false
  let oid = ''
  let upstream = null
  let ahead = 0
  let behind = 0
  const entries = []

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]
    if (record.length === 0) continue
    if (record.startsWith('# ')) {
      const header = record.slice(2)
      if (header.startsWith('branch.head ')) {
        branch = header.slice('branch.head '.length)
        if (branch === '(detached)') { detached = true; branch = 'HEAD' }
      } else if (header.startsWith('branch.oid ')) {
        const value = header.slice('branch.oid '.length).trim()
        if (value !== '(initial)' && /^[0-9a-f]{7,40}$/i.test(value)) oid = value.slice(0, 7)
      } else if (header.startsWith('branch.upstream ')) {
        upstream = header.slice('branch.upstream '.length)
      } else if (header.startsWith('branch.ab ')) {
        const match = /^\+(\d+) -(\d+)$/.exec(header.slice('branch.ab '.length))
        if (match !== null) { ahead = Number(match[1]); behind = Number(match[2]) }
      }
      continue
    }
    const kind = record[0]
    if (kind === '1' || kind === '2') {
      const fields = record.split(' ')
      const xy = fields[1] ?? '..'
      const isRename = kind === '2'
      const pathStart = isRename ? 9 : 8
      const filePath = fields.slice(pathStart).join(' ')
      const origPath = isRename ? records[index + 1] ?? '' : ''
      if (isRename) index += 1
      entries.push({ path: filePath, origPath, index: xy[0], worktree: xy[1] })
      continue
    }
    if (kind === 'u') {
      const fields = record.split(' ')
      entries.push({ path: fields.slice(10).join(' '), origPath: '', index: 'U', worktree: 'U', conflict: true })
      continue
    }
    if (kind === '?') {
      entries.push({ path: record.slice(2), origPath: '', index: '.', worktree: '?', untracked: true })
    }
  }

  const staged = []
  const changes = []
  for (const entry of entries) {
    if (entry.index !== '.' && entry.index !== '?') {
      staged.push({
        path: entry.path,
        origPath: entry.origPath,
        status: entry.conflict === true ? 'C' : statusLetter(entry.index),
        staged: true,
      })
    }
    if (entry.untracked === true) {
      changes.push({ path: entry.path, origPath: '', status: 'U', staged: false })
    } else if (entry.conflict === true) {
      changes.push({ path: entry.path, origPath: '', status: 'C', staged: false })
    } else if (entry.worktree !== '.' && entry.worktree !== '?') {
      changes.push({ path: entry.path, origPath: entry.origPath, status: statusLetter(entry.worktree), staged: false })
    }
  }

  return { branch, detached, oid, upstream, ahead, behind, staged, changes }
}

/**
 * 一次解析 `.git` / `commondir`，并行读取变基、合并与储藏存在性，避免重复 stat `.git` 三次。
 * @param {string} repository 仓库工作区路径。
 * @returns {Promise<{ rebase: { inProgress: boolean, kind: 'merge' | 'apply' | null }, merge: { inProgress: boolean }, hasStash: boolean }>} 元数据。
 */
export async function readGitMetadata(repository) {
  const gitDirectory = await resolveGitDirectory(repository)
  if (gitDirectory === null) {
    return { rebase: { inProgress: false, kind: null }, merge: { inProgress: false }, hasStash: true }
  }
  const common = await fs.readFile(path.join(gitDirectory, 'commondir'), 'utf8').catch(() => '')
  const trimmed = common.trim()
  const commonDir = trimmed === ''
    ? gitDirectory
    : (path.isAbsolute(trimmed) ? trimmed : path.resolve(gitDirectory, trimmed))
  const exists = target => fs.stat(target).then(() => true, () => false)
  const [rebaseMerge, rebaseApply, merging, reftable, refsStash, logsStash] = await Promise.all([
    exists(path.join(gitDirectory, 'rebase-merge')),
    exists(path.join(gitDirectory, 'rebase-apply')),
    exists(path.join(gitDirectory, 'MERGE_HEAD')),
    exists(path.join(commonDir, 'reftable')),
    exists(path.join(commonDir, 'refs', 'stash')),
    exists(path.join(commonDir, 'logs', 'refs', 'stash')),
  ])
  const kind = rebaseMerge ? 'merge' : (rebaseApply ? 'apply' : null)
  return {
    rebase: { inProgress: kind !== null, kind },
    merge: { inProgress: merging },
    hasStash: reftable || refsStash || logsStash,
  }
}

/**
 * 轻量读取当前 HEAD 分支或游离短哈希（供 history 翻页等场景使用，避免触发全库 git status）。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {{ signal?: AbortSignal }} [options] 选项。
 * @returns {Promise<{ branch: string, detached: boolean, oid: string }>} HEAD 摘要。
 */
export async function readHeadRef(git, repository, options = {}) {
  const signalOpt = options.signal !== undefined ? { signal: options.signal } : undefined
  const sym = await git.safe(repository, ['symbolic-ref', '--short', 'HEAD'], signalOpt)
  if (sym.ok && sym.stdout.trim() !== '') {
    return { branch: sym.stdout.trim(), detached: false, oid: '' }
  }
  const rev = await git.safe(repository, ['rev-parse', '--short', 'HEAD'], signalOpt)
  return { branch: 'HEAD', detached: true, oid: rev.ok ? rev.stdout.trim() : '' }
}

/**
 * 读取一个仓库的完整状态。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {{ path: string, name: string, primary: boolean }} repository 仓库描述。
 * @param {{ signal?: AbortSignal }} [options] 选项。
 * @returns {Promise<object>} 面板使用的仓库状态。
 */
export async function readRepositoryStatus(git, repository, options = {}) {
  const signalOpt = options.signal !== undefined ? { signal: options.signal } : undefined
  const result = await git.safe(repository.path, ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all'], signalOpt)
  if (!result.ok) {
    throw new ScopeError(result.summary === '' ? '读取仓库状态失败' : result.summary, 'status-failed')
  }
  const parsed = parsePorcelainV2(result.stdout)
  return {
    name: repository.name,
    path: repository.path,
    primary: repository.primary === true,
    branch: parsed.branch === '' ? '—' : parsed.branch,
    detached: parsed.detached,
    oid: parsed.oid,
    upstream: parsed.upstream,
    ahead: parsed.ahead,
    behind: parsed.behind,
    staged: parsed.staged,
    changes: parsed.changes,
    total: parsed.staged.length + parsed.changes.length,
  }
}
