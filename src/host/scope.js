/**
 * 路径与仓库边界校验。
 *
 * 客户端的 Git 操作只提交仓库绝对路径；这里把它解析成真实路径，确认它落在
 * 某个已登记工作区（或用户手动添加的目录）之内且包含 `.git`，再把仓库内文件
 * 路径限制为不含 `..` 的相对路径。所有失败都抛出 {@link ScopeError}。
 */

import fs from 'node:fs/promises'
import path from 'node:path'

/** 越界或非法路径。 */
export class ScopeError extends Error {
  /**
   * @param {string} message 说明。
   * @param {string} [code] 错误码。
   */
  constructor(message, code = 'path-out-of-scope') {
    super(message)
    this.name = 'ScopeError'
    this.code = code
  }
}

/**
 * 判断 `target` 是否等于 `root` 或位于其内部。
 * @param {string} root 根目录（真实路径）。
 * @param {string} target 目标路径（真实路径）。
 * @returns {boolean} 是否在内部。
 */
function isInside(root, target) {
  const relative = path.relative(root, target)
  if (relative === '') return true
  return !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * 解析真实路径。
 * @param {string} target 待解析路径。
 * @param {string} message 失败说明。
 * @returns {Promise<string>} 真实路径。
 */
async function realPath(target, message) {
  try {
    return await fs.realpath(target)
  } catch {
    throw new ScopeError(message, 'path-not-found')
  }
}

/**
 * 创建仓库作用域校验器。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @param {{ allowedRoots: () => Promise<string[]> }} directories 目录注册表。
 * @returns {object} 校验器。
 */
export function createRepositoryScope(ctx, directories) {
  /**
   * 命中的扫描范围。
   * @param {string} repository 仓库真实路径。
   * @returns {Promise<string | null>} 包含它的根目录。
   */
  async function containingRoot(repository) {
    const roots = await directories.allowedRoots()
    return roots.find(root => isInside(root, repository)) ?? null
  }

  /**
   * 解析并校验一个仓库目录。
   * @param {unknown} input 客户端提交的绝对路径。
   * @returns {Promise<{ repository: string, root: string }>} 解析结果。
   */
  async function resolveRepository(input) {
    if (typeof input !== 'string' || input.length === 0) throw new ScopeError('缺少仓库路径', 'repository-required')
    if (!path.isAbsolute(input)) throw new ScopeError('仓库路径必须是绝对路径', 'repository-not-absolute')
    const repository = await realPath(input, '仓库路径不存在')
    const root = await containingRoot(repository)
    if (root === null) throw new ScopeError('仓库不在任何已登记的工作区内', 'path-out-of-scope')
    const gitEntry = path.join(repository, '.git')
    const exists = await fs.stat(gitEntry).then(() => true, () => false)
    if (!exists) throw new ScopeError('目标目录不是 Git 仓库', 'not-a-repository')
    return { repository, root }
  }

  /**
   * 解析仓库内的相对路径。
   * @param {string} repositoryRoot 仓库真实路径。
   * @param {unknown} input 相对路径。
   * @returns {Promise<{ absolute: string, relative: string }>} 解析结果。
   */
  async function resolveRepositoryPath(repositoryRoot, input) {
    if (typeof input !== 'string' || input.length === 0) throw new ScopeError('缺少文件路径', 'path-required')
    if (input.includes('\0')) throw new ScopeError('文件路径非法')
    if (path.isAbsolute(input)) throw new ScopeError('文件路径必须是仓库内相对路径')
    const normalized = input.replace(/\\/g, '/').replace(/^\.\//, '')
    if (normalized === '' || normalized === '.') throw new ScopeError('文件路径非法')
    const segments = normalized.split('/')
    if (segments.some(segment => segment === '..')) throw new ScopeError('文件路径不允许包含上级目录')
    const absolute = path.resolve(repositoryRoot, normalized)
    if (!isInside(repositoryRoot, absolute)) throw new ScopeError('文件路径超出仓库范围')
    return { absolute, relative: segments.join('/') }
  }

  /**
   * 校验一组仓库内相对路径。
   * @param {string} repositoryRoot 仓库真实路径。
   * @param {unknown} input 相对路径数组。
   * @returns {Promise<{ absolute: string, relative: string }[]>} 解析结果。
   */
  async function resolveRepositoryPaths(repositoryRoot, input) {
    if (!Array.isArray(input) || input.length === 0) throw new ScopeError('缺少文件列表', 'paths-required')
    if (input.length > 5000) throw new ScopeError('单次操作文件数过多')
    const resolved = []
    for (const entry of input) resolved.push(await resolveRepositoryPath(repositoryRoot, entry))
    return resolved
  }

  return { resolveRepository, resolveRepositoryPath, resolveRepositoryPaths, allowedRoots: directories.allowedRoots }
}
