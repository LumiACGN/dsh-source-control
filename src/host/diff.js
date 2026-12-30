/**
 * 单文件 Unified Diff 生成。
 *
 * 已暂存的改动走 `git diff --cached`，未暂存的走 `git diff`；未跟踪文件没有
 * 基线，直接读取内容并合成为“全部新增”的补丁。所有输出都限长，避免超大文件
 * 撑爆页面。
 */

import fs from 'node:fs/promises'
import path from 'node:path'

/** 单次返回给前端的 diff 字符上限。 */
export const DIFF_MAX_CHARS = 200_000
/** 预览未跟踪文件时读取的最大字节数。 */
const UNTRACKED_MAX_BYTES = 512 * 1024

/**
 * 判断一段文本是否像二进制内容。
 * @param {Buffer} buffer 文件内容。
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
 * 统计 diff 中新增/删除的行数。
 * @param {string} text diff 文本。
 * @returns {{ added: number, removed: number }} 行数统计。
 */
export function countDiffLines(text) {
  let added = 0
  let removed = 0
  for (const line of text.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1
  }
  return { added, removed }
}

/**
 * 把未跟踪文件合成为“全部新增”的补丁。
 * @param {string} absolutePath 文件绝对路径。
 * @param {string} relativePath 仓库内相对路径。
 * @returns {Promise<object>} diff 结果。
 */
async function synthesizeUntrackedDiff(absolutePath, relativePath) {
  const stats = await fs.stat(absolutePath).catch(() => null)
  if (stats === null) {
    return { text: '', truncated: false, binary: false, isUntracked: true, added: 0, removed: 0, empty: true }
  }
  if (stats.isDirectory()) {
    return { text: `未跟踪目录：${relativePath}\n（目录下的文件分别列出，可在更改列表逐项预览）`, truncated: false, binary: false, isUntracked: true, added: 0, removed: 0, empty: true }
  }
  const handle = await fs.open(absolutePath, 'r').catch(() => null)
  if (handle === null) {
    return { text: '无法读取该文件', truncated: false, binary: false, isUntracked: true, added: 0, removed: 0, empty: false }
  }
  try {
    const length = Math.min(stats.size, UNTRACKED_MAX_BYTES)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, 0)
    if (looksBinary(buffer)) {
      return { text: `二进制文件，大小 ${stats.size} 字节，不提供文本预览`, truncated: false, binary: true, isUntracked: true, added: 0, removed: 0, empty: false }
    }
    const content = buffer.toString('utf8')
    const lines = content.split(/\r?\n/)
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    const added = lines.length
    const body = lines.map(line => `+${line}`).join('\n')
    const truncated = stats.size > length || body.length > DIFF_MAX_CHARS
    const bounded = body.length > DIFF_MAX_CHARS ? body.slice(0, DIFF_MAX_CHARS) : body
    const text = [`--- /dev/null`, `+++ b/${relativePath}`, `@@ -0,0 +1,${added} @@`, bounded].join('\n')
    return { text, truncated, binary: false, isUntracked: true, added, removed: 0, empty: lines.length === 0 }
  } finally {
    await handle.close().catch(() => {})
  }
}

/**
 * 生成一个文件的 unified diff。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repositoryRoot 仓库真实路径。
 * @param {string} relativePath 仓库内相对路径。
 * @param {{ staged?: boolean, absolutePath?: string, signal?: AbortSignal }} [options] 选项。
 * @returns {Promise<object>} diff 结果。
 */
export async function buildFileDiff(git, repositoryRoot, relativePath, options = {}) {
  const baseArgs = ['--no-color', '--no-ext-diff', '--unified=3']
  const args = options.staged === true
    ? ['diff', '--cached', ...baseArgs, '--', relativePath]
    : ['diff', ...baseArgs, '--', relativePath]
  const result = typeof git.streamHead === 'function'
    ? await git.streamHead(repositoryRoot, args, { maxChars: DIFF_MAX_CHARS, signal: options.signal })
    : await git.safe(repositoryRoot, args, options.signal !== undefined ? { signal: options.signal } : undefined)
  let text = result.stdout
  let isUntracked = false

  if (text.trim() === '' && options.staged !== true && result.aborted !== true) {
    const synthesized = await synthesizeUntrackedDiff(options.absolutePath ?? path.join(repositoryRoot, ...relativePath.split('/')), relativePath)
    if (synthesized.text.trim() !== '') return synthesized
    isUntracked = true
    return { text: '该文件没有可显示的差异。', truncated: false, binary: false, isUntracked, added: 0, removed: 0, empty: true }
  }

  const binary = /^(?:Binary files .* differ|GIT binary patch)$/m.test(text)
  if (binary) {
    return { text: text.trim() === '' ? '二进制文件，不提供文本预览' : text.trim(), truncated: false, binary: true, isUntracked, added: 0, removed: 0, empty: false }
  }

  const truncated = result.truncated === true || text.length > DIFF_MAX_CHARS
  if (truncated) text = `${text.slice(0, DIFF_MAX_CHARS)}\n\n… 差异过长，已截断显示`
  const counts = countDiffLines(text)
  return { text, truncated, binary: false, isUntracked, added: counts.added, removed: counts.removed, empty: text.trim() === '' }
}
