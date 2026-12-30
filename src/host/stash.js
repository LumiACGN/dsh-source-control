/**
 * Git 储藏（Stash）读写。
 *
 * 列表用 `git stash list --format=%gd<US>%ct<US>%gs` 一次取回引用、时间戳与
 * 说明；所有命令仍是参数数组，编码由执行器统一带 `-c core.quotepath=false`，
 * 中文备注与中文文件名不会乱码。
 */

import { DIFF_MAX_CHARS, countDiffLines } from './diff.js'
import { GitError } from './git.js'

/** 列表字段分隔符（ASCII Unit Separator，几乎不会出现在提交说明里）。 */
const FIELD = '\u001f'

/**
 * 解析 `git stash list` 输出。
 * @param {string} stdout 命令输出。
 * @returns {{ index: number, ref: string, timestamp: number, message: string }[]} 储藏列表。
 */
function parseStashList(stdout) {
  const records = []
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    if (line.trim() === '') continue
    const [rawRef, rawTime, ...rest] = line.split(FIELD)
    const match = /^stash@\{(\d+)\}$/.exec((rawRef ?? '').trim())
    if (match === null) continue
    const index = Number(match[1])
    records.push({
      index,
      ref: `stash@{${index}}`,
      timestamp: Number(rawTime) || 0,
      message: rest.join(FIELD).trim(),
    })
  }
  return records.sort((left, right) => left.index - right.index)
}

/**
 * 读取一个仓库的储藏列表；失败时视为空列表（不阻断整体刷新）。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {{ signal?: AbortSignal }} [options] 选项。
 * @returns {Promise<{ index: number, ref: string, timestamp: number, message: string }[]>} 储藏列表。
 */
export async function readStashList(git, repository, options = {}) {
  const signalOpt = options.signal !== undefined ? { signal: options.signal } : undefined
  const result = await git.safe(repository, ['stash', 'list', `--format=%gd${FIELD}%ct${FIELD}%gs`], signalOpt)
  if (!result.ok) return []
  return parseStashList(result.stdout)
}

/**
 * 读取一条储藏的完整补丁（含未跟踪文件，流式截断防止大补丁撑爆内存）。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {string} ref 形如 `stash@{0}`。
 * @param {{ signal?: AbortSignal }} [options] 选项。
 * @returns {Promise<{ text: string, added: number, removed: number, truncated: boolean }>} 补丁内容。
 */
export async function readStashDiff(git, repository, ref, options = {}) {
  const runDiff = args => (typeof git.streamHead === 'function'
    ? git.streamHead(repository, args, { maxChars: DIFF_MAX_CHARS, signal: options.signal })
    : git.safe(repository, args, options.signal !== undefined ? { signal: options.signal } : undefined))
  let result = await runDiff(['stash', 'show', '-p', '--include-untracked', ref])
  if (!result.ok && result.aborted !== true) {
    // 旧版 git 不支持 --include-untracked：退回普通补丁。
    result = await runDiff(['stash', 'show', '-p', ref])
  }
  if (!result.ok) {
    throw new GitError(result.summary === '' ? '读取储藏内容失败' : `读取储藏内容失败：${result.summary}`, { code: 'stash-diff-failed' })
  }
  let text = result.stdout
  const truncated = result.truncated === true || text.length > DIFF_MAX_CHARS
  if (truncated) text = `${text.slice(0, DIFF_MAX_CHARS)}\n\n… 差异过长，已截断显示`
  const counts = countDiffLines(text)
  return { text, added: counts.added, removed: counts.removed, truncated }
}
