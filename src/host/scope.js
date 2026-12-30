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
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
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
    if (input.includes('\0')) throw new ScopeError('文件路径非法', 'path-invalid')
    if (path.isAbsolute(input)) throw new ScopeError('文件路径必须是仓库内相对路径', 'path-invalid')
    const raw = input.replace(/\\/g, '/')
    if (/^[a-zA-Z]:/.test(raw)) throw new ScopeError('文件路径不能包含驱动器前缀', 'path-invalid')
    if (raw.startsWith('/')) throw new ScopeError('文件路径必须是仓库内相对路径', 'path-invalid')
    if (raw.split('/').some(segment => segment === '..')) throw new ScopeError('文件路径不允许包含上级目录', 'path-out-of-scope')
    const normalized = path.posix.normalize(raw).replace(/\/+$/, '')
    if (normalized === '' || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
      throw new ScopeError('文件路径非法', 'path-invalid')
    }
    const segments = normalized.split('/')
    if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
      throw new ScopeError('文件路径非法', 'path-invalid')
    }
    if (segments.some(segment => segment.replace(/[. ]+$/g, '').toLowerCase() === '.git')) {
      throw new ScopeError('不允许直接操作 .git 内部文件', 'git-internal-path')
    }
    const absolute = path.resolve(repositoryRoot, normalized)
    const relativeToRoot = path.relative(repositoryRoot, absolute)
    if (relativeToRoot === '' || !isInside(repositoryRoot, absolute)) {
      throw new ScopeError('文件路径超出仓库范围', 'path-out-of-scope')
    }

    // 检查目标本身是否为悬空符号链接（指向仓库外部的未创建目标同样应拦截）
    const linkStats = await fs.lstat(absolute).catch(() => null)
    if (linkStats?.isSymbolicLink()) {
      const targetReal = await fs.realpath(absolute).catch(() => null)
      if (targetReal !== null) {
        if (!isInside(repositoryRoot, targetReal)) {
          throw new ScopeError('符号链接指向仓库范围之外', 'symlink-out-of-scope')
        }
      } else {
        const rawTarget = await fs.readlink(absolute).catch(() => null)
        if (rawTarget !== null) {
          const resolvedTarget = path.resolve(path.dirname(absolute), rawTarget)
          if (!isInside(repositoryRoot, resolvedTarget)) {
            throw new ScopeError('符号链接指向仓库范围之外', 'symlink-out-of-scope')
          }
        }
      }
    }

    // 沿父目录向上找到最近存在的实体，验证 realpath 未逃逸出仓库
    let probe = absolute
    for (;;) {
      const real = await fs.realpath(probe).catch(() => null)
      if (real !== null) {
        if (!isInside(repositoryRoot, real)) {
          throw new ScopeError('符号链接指向仓库范围之外', 'symlink-out-of-scope')
        }
        break
      }
      const parent = path.dirname(probe)
      if (parent === probe) break
      probe = parent
    }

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
