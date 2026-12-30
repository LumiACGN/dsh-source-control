/**
 * 文件增删行数统计。
 *
 * 用两次 `git diff --numstat -z` 汇总未暂存/已暂存的改动（避免逐文件跑 diff），
 * 未跟踪文件在体积可控时本地按行数统计；二进制文件一律不带数字。
 */

import fs from 'node:fs/promises'
import path from 'node:path'

import { mapLimit } from './concurrency.js'

/** 未跟踪文件参与行数统计的最大字节数。 */
const UNTRACKED_MAX_BYTES = 1024 * 1024
/** 单仓库最多统计多少个未跟踪文件，避免异常仓库拖慢刷新。 */
const UNTRACKED_MAX_FILES = 50
/** 分块计行缓冲区大小（复用固定小缓冲，避免一次性分配大 Buffer/字符串/数组）。 */
const CHUNK_BYTES = 64 * 1024
/** 二进制探测窗口大小（前 8KB）。 */
const BINARY_SAMPLE_BYTES = 8000

/**
 * 判断前若干字节是否像二进制。
 * @param {Buffer} buffer 内容。
 * @returns {boolean} 是否二进制。
 */
function looksBinary(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8000))
  for (const byte of sample) {
    if (byte === 0) return true
  }
  return false
}

/**
 * 解析 `git diff --numstat -z` 输出。
 *
 * 普通记录形如 `<add>\t<del>\t<path>\0`；重命名记录为 `<add>\t<del>\t\0<old>\0<new>\0`。
 * @param {string} text 命令输出。
 * @returns {Map<string, { additions: number, deletions: number, binary: boolean }>} 按路径索引的统计。
 */
export function parseNumstat(text) {
  const stats = new Map()
  const tokens = String(text ?? '').split('\0')
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token === '') continue
    const firstTab = token.indexOf('\t')
    const secondTab = firstTab < 0 ? -1 : token.indexOf('\t', firstTab + 1)
    if (firstTab < 0 || secondTab < 0) continue
    const rawAdd = token.slice(0, firstTab)
    const rawDel = token.slice(firstTab + 1, secondTab)
    const binary = rawAdd === '-' || rawDel === '-'
    let path = token.slice(secondTab + 1)
    if (path === '') {
      // 重命名/复制：旧路径与新路径各占一个记录；统计归档到新路径。
      const oldPath = tokens[index + 1] ?? ''
      const newPath = tokens[index + 2] ?? ''
      index += 2
      path = newPath === '' ? oldPath : newPath
    }
    if (path === '') continue
    stats.set(path, {
      additions: binary ? 0 : Number(rawAdd) || 0,
      deletions: binary ? 0 : Number(rawDel) || 0,
      binary,
    })
  }
  return stats
}

/**
 * 读取仓库的未暂存 / 已暂存行数统计（可按需跳过干净侧，避免无谓子进程）。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {{ needUnstaged?: boolean, needStaged?: boolean, signal?: AbortSignal }} [options] 选项。
 * @returns {Promise<{ unstaged: Map<string, object>, staged: Map<string, object> }>} 统计。
 */
export async function readNumstat(git, repository, options = {}) {
  const needUnstaged = options.needUnstaged !== false
  const needStaged = options.needStaged !== false
  const signalOpt = options.signal !== undefined ? { signal: options.signal } : undefined
  const [unstaged, staged] = await Promise.all([
    needUnstaged ? git.safe(repository, ['diff', '--numstat', '-z', '--no-color', '--no-ext-diff'], signalOpt) : null,
    needStaged ? git.safe(repository, ['diff', '--cached', '--numstat', '-z', '--no-color', '--no-ext-diff'], signalOpt) : null,
  ])
  return {
    unstaged: unstaged !== null && unstaged.ok ? parseNumstat(unstaged.stdout) : new Map(),
    staged: staged !== null && staged.ok ? parseNumstat(staged.stdout) : new Map(),
  }
}

/**
 * 统计一个未跟踪文件的行数：复用 64KB 固定缓冲逐块扫描字节 `0x0a`，前 8KB 命中 `0x00` 立即判二进制提前结束。
 * @param {string} absolutePath 文件绝对路径。
 * @returns {Promise<{ additions: number, deletions: number, binary: boolean } | null>} 统计。
 */
export async function countUntrackedFile(absolutePath) {
  const stats = await fs.lstat(absolutePath).catch(() => null)
  if (stats === null || stats.isSymbolicLink() || !stats.isFile() || stats.size > UNTRACKED_MAX_BYTES) return null
  if (stats.size === 0) return { additions: 0, deletions: 0, binary: false }
  const handle = await fs.open(absolutePath, 'r').catch(() => null)
  if (handle === null) return null
  try {
    const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, stats.size))
    let offset = 0
    let newlineCount = 0
    let lastByte = 0
    let checkedBinary = 0
    while (offset < stats.size) {
      const toRead = Math.min(buffer.length, stats.size - offset)
      const { bytesRead } = await handle.read(buffer, 0, toRead, offset)
      if (bytesRead <= 0) break
      if (checkedBinary < BINARY_SAMPLE_BYTES) {
        const sampleEnd = Math.min(bytesRead, BINARY_SAMPLE_BYTES - checkedBinary)
        for (let i = 0; i < sampleEnd; i += 1) {
          if (buffer[i] === 0) return { additions: 0, deletions: 0, binary: true }
        }
        checkedBinary += sampleEnd
      }
      for (let i = 0; i < bytesRead; i += 1) {
        if (buffer[i] === 0x0a) newlineCount += 1
      }
      lastByte = buffer[bytesRead - 1]
      offset += bytesRead
    }
    if (offset === 0) return { additions: 0, deletions: 0, binary: false }
    const additions = newlineCount + (lastByte === 0x0a ? 0 : 1)
    return { additions, deletions: 0, binary: false }
  } catch {
    return null
  } finally {
    await handle.close().catch(() => {})
  }
}

/**
 * 为未跟踪文件批量补上新增行数（并发上限 4，防止同时打开几十个大文件）。
 * @param {{ path: string, status: string, staged?: boolean }[]} entries 更改条目。
 * @param {string} repository 仓库真实路径。
 * @returns {Promise<void>} 完成后原地写入 `additions` / `deletions` / `binary`。
 */
export async function annotateUntracked(entries, repository) {
  const untracked = entries.filter(entry => entry.status === 'U').slice(0, UNTRACKED_MAX_FILES)
  await mapLimit(untracked, 4, async (entry) => {
    const counted = await countUntrackedFile(path.join(repository, ...entry.path.split('/')))
    if (counted !== null) {
      entry.additions = counted.additions
      entry.deletions = counted.deletions
      entry.binary = counted.binary
    }
  })
}
