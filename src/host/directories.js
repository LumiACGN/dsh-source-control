/**
 * 扫描范围（工作区目录）解析与持久化。
 *
 * DSH 的 `Workspace` 实体本身不携带目录字段，目录在它的默认环境里：
 * `ctx.workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`。
 * 这里把「全部已登记工作区」解析成可扫描的目录清单，并额外允许用户手动添加
 * 父目录/工作区目录（服务端持久化，客户端只提交路径，不参与目录枚举）。
 */

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { ScopeError } from './scope.js'

/** 汇总视图的 scope id。 */
export const ALL_SCOPES = 'all'

/** 持久化版本，结构变化时递增。 */
const STORE_VERSION = 1

/**
 * 插件数据目录下的文件路径（profile 的 `plugin-data/dsh-source-control/`）。
 * @param {string} name 文件名。
 * @returns {string} 绝对路径。
 */
export function pluginDataPath(name) {
  const profileDir = process.env.DSH_PROFILE_DIR
  const base = typeof profileDir === 'string' && profileDir.length > 0
    ? profileDir
    : path.join(os.homedir(), '.dsh')
  return path.join(base, 'plugin-data', 'dsh-source-control', name)
}

/**
 * 统一路径比较口径：Windows 下大小写不敏感。
 * @param {string} target 路径。
 * @returns {string} 比较用键。
 */
export function pathKey(target) {
  const resolved = path.resolve(target)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** 按目标文件路径串行化原子写入，防止并发写破坏 JSON。 */
const writeQueues = new Map()

/**
 * 原子写入 JSON 文件（先写临时文件再 rename，并发写入自动排队）。
 * @param {string} file 目标路径。
 * @param {unknown} data JSON 数据。
 * @returns {Promise<void>}
 */
export async function atomicWriteJson(file, data) {
  const key = pathKey(file)
  const previous = writeQueues.get(key) ?? Promise.resolve()
  const task = previous.catch(() => {}).then(async () => {
    const dir = path.dirname(file)
    await fs.mkdir(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
    try {
      await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
      await fs.rename(tmp, file)
    } catch (error) {
      await fs.unlink(tmp).catch(() => {})
      const message = error instanceof Error ? error.message : String(error)
      throw new ScopeError(`保存配置失败：${message}`, 'persist-failed')
    }
  })
  writeQueues.set(key, task)
  try {
    await task
  } finally {
    if (writeQueues.get(key) === task) writeQueues.delete(key)
  }
}

/**
 * 创建目录注册表。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @param {{ extraDirectories?: string[] }} [config] 插件配置。
 * @returns {object} 目录注册表。
 */
export function createDirectoryRegistry(ctx, config = {}) {
  /** 手动添加的目录（持久化）。 */
  let manual = []
  let loaded = false
  let loading = null

  /**
   * 持久化文件位置：优先 profile 目录下的插件数据目录，其次用户主目录。
   * @returns {string} 文件路径。
   */
  function storePath() {
    return pluginDataPath('directories.json')
  }

  /** 读取持久化的手动目录。 */
  async function load() {
    if (loaded) return
    if (loading !== null) { await loading; return }
    loading = (async () => {
      try {
        const text = await fs.readFile(storePath(), 'utf8')
        const parsed = JSON.parse(text)
        if (parsed?.version === STORE_VERSION && Array.isArray(parsed.directories)) {
          manual = parsed.directories
            .filter(entry => entry !== null && typeof entry === 'object' && typeof entry.path === 'string')
            .map(entry => ({ id: `manual:${pathKey(entry.path)}`, title: String(entry.title ?? path.basename(entry.path)), path: entry.path, kind: 'manual' }))
        }
      } catch {
        manual = []
      } finally {
        loaded = true
        loading = null
      }
    })()
    await loading
  }

  /** 写回手动目录。 */
  async function save() {
    await atomicWriteJson(storePath(), {
      version: STORE_VERSION,
      directories: manual.map(entry => ({ title: entry.title, path: entry.path })),
    })
  }

  /**
   * 解析一个工作区的默认目录。
   * @param {any} registry 工作区注册表。
   * @param {any} workspace 工作区实体。
   * @returns {string | null} 目录。
   */
  function workspaceDirectory(registry, workspace) {
    const environmentId = workspace?.defaultEnvironmentId
    if (environmentId === undefined) return null
    try {
      const main = registry.environments?.mainDirectory?.(environmentId)
      if (typeof main === 'string' && main.length > 0) return main
    } catch {
      // 环境缺失时退回资源列表。
    }
    try {
      const environment = registry.environments?.get?.(environmentId)
      const first = environment?.resources?.[0]?.path
      if (typeof first === 'string' && first.length > 0) return first
    } catch {
      // 忽略：由调用方决定是否跳过。
    }
    return null
  }

  /**
   * 已登记的 DSH 工作区。
   * @returns {Promise<object[]>} 目录清单。
   */
  async function registeredWorkspaces() {
    const registry = ctx.get('workspaceRegistry')
    if (typeof registry?.list !== 'function') return []
    const scopes = []
    for (const workspace of registry.list()) {
      const directory = workspaceDirectory(registry, workspace)
      if (directory === null) continue
      scopes.push({
        id: `workspace:${String(workspace.id)}`,
        title: typeof workspace.title === 'string' && workspace.title.length > 0 ? workspace.title : path.basename(directory),
        path: directory,
        kind: 'workspace',
      })
    }
    return scopes
  }

  /**
   * 当前会话的默认工作目录（作为兜底扫描范围）。
   * @returns {string | null} 目录。
   */
  function sessionDirectory() {
    const workingDirectory = ctx.get('workingDirectory')
    return typeof workingDirectory?.defaultDirectory === 'string' && workingDirectory.defaultDirectory.length > 0
      ? workingDirectory.defaultDirectory
      : null
  }

  /**
   * 全部扫描范围，按「工作区 → 会话目录 → 手动目录」排序并去重。
   * @returns {Promise<object[]>} 范围清单。
   */
  async function list() {
    await load()
    const scopes = []
    const seen = new Set()
    const push = candidate => {
      const key = pathKey(candidate.path)
      if (seen.has(key)) return
      seen.add(key)
      scopes.push(candidate)
    }
    for (const scope of await registeredWorkspaces()) push(scope)
    const session = sessionDirectory()
    if (session !== null) push({ id: `session:${pathKey(session)}`, title: `${path.basename(session) || session}（当前会话目录）`, path: session, kind: 'session' })
    for (const entry of manual) push({ ...entry })
    for (const extra of config.extraDirectories ?? []) {
      if (typeof extra !== 'string' || extra.length === 0) continue
      push({ id: `config:${pathKey(extra)}`, title: path.basename(extra) || extra, path: extra, kind: 'config' })
    }
    return scopes
  }

  /** 根目录 realpath 短 TTL 缓存（5 秒，上限 256 项），增删目录时立即失效。 */
  const REALPATH_CACHE_TTL_MS = 5_000
  const REALPATH_CACHE_MAX = 256
  const realPathCache = new Map()

  function clearRealPathCache() {
    realPathCache.clear()
  }

  async function cachedRealPath(target) {
    const key = pathKey(target)
    const now = Date.now()
    const hit = realPathCache.get(key)
    if (hit !== undefined && now < hit.expiresAt) return hit.value
    const real = await fs.realpath(target).catch(() => null)
    if (realPathCache.size >= REALPATH_CACHE_MAX) {
      const oldest = realPathCache.keys().next().value
      if (oldest !== undefined) realPathCache.delete(oldest)
    }
    realPathCache.set(key, { value: real, expiresAt: now + REALPATH_CACHE_TTL_MS })
    return real
  }

  /**
   * 允许 Git 操作覆盖的根目录集合（并行解析并带短 TTL 缓存）。
   * @returns {Promise<string[]>} 真实路径列表。
   */
  async function allowedRoots() {
    const scopes = await list()
    const resolved = await Promise.all(scopes.map(scope => cachedRealPath(scope.path)))
    return resolved.filter(item => item !== null)
  }

  /**
   * 手动添加一个目录。
   * @param {unknown} input 绝对路径。
   * @returns {Promise<object[]>} 更新后的范围清单。
   */
  async function add(input) {
    await load()
    if (typeof input !== 'string' || input.trim().length === 0) throw new ScopeError('缺少目录路径', 'directory-required')
    const candidate = input.trim()
    if (!path.isAbsolute(candidate)) throw new ScopeError('目录路径必须是绝对路径', 'directory-not-absolute')
    const stats = await fs.stat(candidate).catch(() => null)
    if (stats === null || !stats.isDirectory()) throw new ScopeError('目录不存在或不是目录', 'directory-not-found')
    const real = await fs.realpath(candidate)
    if (path.parse(real).root === real) {
      throw new ScopeError('不能将磁盘根目录添加为扫描目录', 'directory-root-disallowed')
    }
    if (!manual.some(entry => pathKey(entry.path) === pathKey(real))) {
      manual.push({ id: `manual:${pathKey(real)}`, title: path.basename(real) || real, path: real, kind: 'manual' })
      clearRealPathCache()
      await save()
    }
    return list()
  }

  /**
   * 移除一个手动添加的目录。
   * @param {unknown} input 目录 id 或路径。
   * @returns {Promise<object[]>} 更新后的范围清单。
   */
  async function remove(input) {
    await load()
    if (typeof input !== 'string' || input.length === 0) throw new ScopeError('缺少目录标识', 'directory-required')
    const before = manual.length
    manual = manual.filter(entry => entry.id !== input && pathKey(entry.path) !== pathKey(input))
    if (manual.length !== before) {
      clearRealPathCache()
      await save()
    }
    return list()
  }

  return { list, allowedRoots, add, remove, storePath }
}
