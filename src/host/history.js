/**
 * 分支、提交历史与单次提交内容读取。
 *
 * 分隔符直接用 ASCII 单元/记录分隔符（U+001F / U+001E）作为字面量，避免提交
 * 消息里的空格、制表符或换行把字段挤错位；所有命令仍是参数数组，编码由执行器
 * 统一带 `-c core.quotepath=false`。
 */

import { DIFF_MAX_CHARS, countDiffLines } from './diff.js'
import { GitError } from './git.js'
import { ScopeError } from './scope.js'

/** 字段分隔符。 */
const FIELD = '\u001f'
/** 提交记录分隔符。 */
const RECORD = '\u001e'

/** 提交哈希校验：7~40 位十六进制。 */
const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/i

/**
 * 校验提交哈希，防止把任意字符串拼进命令。
 * @param {unknown} value 客户端传入的值。
 * @returns {string} 合法哈希。
 */
function assertCommitHash(value) {
  if (typeof value !== 'string' || !COMMIT_PATTERN.test(value)) {
    throw new ScopeError('提交哈希格式非法', 'commit-invalid')
  }
  return value
}

/**
 * 读取本地与远程分支（过滤以 /HEAD 结尾的符号引用）。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {string} current 当前分支名（游离时为 HEAD）。
 * @param {{ signal?: AbortSignal }} [options] 选项。
 * @returns {Promise<{ local: object[], remote: object[], detached: boolean }>} 分支列表。
 */
export async function readBranches(git, repository, current, options = {}) {
  const format = ['%(refname)', '%(refname:short)', '%(committerdate:unix)', '%(objectname:short)'].join(FIELD)
  const result = await git.safe(repository, ['for-each-ref', `--format=${format}`, 'refs/heads', 'refs/remotes'], options.signal !== undefined ? { signal: options.signal } : undefined)
  if (!result.ok) throw new GitError(result.summary === '' ? '读取分支失败' : `读取分支失败：${result.summary}`, { code: 'branches-failed' })
  const local = []
  const remote = []
  for (const line of result.stdout.split(/\r?\n/)) {
    if (line.trim() === '') continue
    const [refname, short, timestamp, sha] = line.split(FIELD)
    if (typeof refname !== 'string' || refname === '') continue
    const name = (short ?? '').trim()
    if (name === '') continue
    if (refname.startsWith('refs/remotes/')) {
      // 过滤 origin/HEAD 这类符号引用。
      if (refname.endsWith('/HEAD')) continue
      remote.push({ name, timestamp: Number(timestamp) || 0, sha: (sha ?? '').trim(), remote: refname.split('/')[2] ?? '' })
      continue
    }
    if (!refname.startsWith('refs/heads/')) continue
    local.push({ name, timestamp: Number(timestamp) || 0, sha: (sha ?? '').trim(), current: name === current })
  }
  local.sort((left, right) => Number(right.current) - Number(left.current) || left.name.localeCompare(right.name))
  remote.sort((left, right) => left.name.localeCompare(right.name))
  return { local, remote, detached: current === 'HEAD' }
}

/**
 * 校验分支名（拒绝空白、以 `-` 开头与非法字符，再用 git 自己的规则兜底）。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {unknown} value 客户端传入的分支名。
 * @returns {Promise<string>} 合法分支名。
 */
export async function assertBranchName(git, repository, value) {
  if (typeof value !== 'string') throw new GitError('分支名不能为空', { code: 'branch-invalid' })
  const name = value.trim()
  if (name === '') throw new GitError('分支名不能为空', { code: 'branch-invalid' })
  if (name.startsWith('-')) throw new GitError('分支名不能以 - 开头', { code: 'branch-invalid' })
  if (/\s/u.test(name)) throw new GitError('分支名不能包含空格', { code: 'branch-invalid' })
  if (/[~^:?*[\\\x00-\x1f\x7f]/u.test(name) || name.includes('..') || name.includes('@{')) {
    throw new GitError('分支名包含非法字符', { code: 'branch-invalid' })
  }
  if (name.endsWith('.') || name.endsWith('/') || name.startsWith('/')) {
    throw new GitError('分支名不能以 . 或 / 结尾', { code: 'branch-invalid' })
  }
  const check = await git.safe(repository, ['check-ref-format', '--branch', name])
  if (!check.ok) throw new GitError(`Git 不接受该分支名：${check.summary === '' ? name : check.summary}`, { code: 'branch-invalid' })
  return name
}

/**
 * 解析 `git log` 输出。
 * @param {string} stdout 命令输出。
 * @returns {object[]} 提交记录。
 */
function parseHistory(stdout) {
  const commits = []
  for (const record of String(stdout ?? '').split(RECORD)) {
    const line = record.replace(/^\r?\n/, '').trim()
    if (line === '') continue
    const [hash, short, subject, author, relative, timestamp, parents] = line.split(FIELD)
    if (typeof hash !== 'string' || hash === '') continue
    const parentList = typeof parents === 'string' && parents.trim() !== '' ? parents.trim().split(/\s+/) : []
    commits.push({
      hash,
      short: (short ?? hash.slice(0, 7)).trim(),
      subject: (subject ?? '').trim(),
      author: (author ?? '').trim(),
      relative: (relative ?? '').trim(),
      timestamp: Number(timestamp) || 0,
      parents: parentList,
      isMerge: parentList.length >= 2,
    })
  }
  return commits
}

/**
 * 读取提交历史。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {{ limit?: number, skip?: number, includeMerges?: boolean, query?: string, signal?: AbortSignal }} options 分页与过滤。
 * @returns {Promise<{ commits: object[], hasMore: boolean }>} 一页提交。
 */
export async function readHistory(git, repository, options = {}) {
  const limit = Math.min(Math.max(Number(options.limit ?? 30), 1), 200)
  const skip = Math.max(Number(options.skip ?? 0), 0)
  const query = typeof options.query === 'string' ? options.query.trim() : ''
  const format = ['%H', '%h', '%s', '%an', '%ar', '%at', '%P'].join(FIELD) + RECORD
  const args = ['log', `--max-count=${limit + 1}`, `--skip=${skip}`, `--pretty=format:${format}`]
  if (options.includeMerges !== true) args.push('--no-merges')
  if (query !== '') args.push('--regexp-ignore-case', '--fixed-strings', `--grep=${query}`)
  const result = await git.safe(repository, args, options.signal !== undefined ? { signal: options.signal } : undefined)
  if (!result.ok) {
    // 空仓库（还没有任何提交）不算错误。
    if (/does not have any commits|unknown revision|bad revision/i.test(result.stderr ?? '')) return { commits: [], hasMore: false }
    throw new GitError(result.summary === '' ? '读取提交历史失败' : `读取提交历史失败：${result.summary}`, { code: 'history-failed' })
  }
  const commits = parseHistory(result.stdout)
  const hasMore = commits.length > limit
  return { commits: commits.slice(0, limit), hasMore }
}

/**
 * 解析 `git show --name-status` 的文件清单。
 * @param {string} stdout 命令输出。
 * @returns {{ status: string, path: string, origPath: string | null }[]} 文件清单。
 */
function parseNameStatus(stdout) {
  const files = []
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    if (line.trim() === '') continue
    const parts = line.split('\t')
    const status = (parts[0] ?? '').trim()
    if (status === '') continue
    const letter = status[0].toUpperCase()
    if (letter === 'R' || letter === 'C') {
      files.push({ status: letter, path: (parts[2] ?? '').trim(), origPath: (parts[1] ?? '').trim() })
      continue
    }
    files.push({ status: letter, path: (parts[1] ?? '').trim(), origPath: null })
  }
  return files.filter(file => file.path !== '')
}

/**
 * 读取一次提交涉及的文件清单。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {{ commit: string, isMerge?: boolean, signal?: AbortSignal }} input 请求参数。
 * @returns {Promise<{ files: object[], hash: string }>} 文件清单。
 */
export async function readCommitFiles(git, repository, input) {
  const commit = assertCommitHash(input.commit)
  const args = ['show', '--name-status', '--pretty=format:']
  if (input.isMerge === true) args.push('-m', '--first-parent')
  args.push(commit, '--')
  const result = await git.safe(repository, args, input.signal !== undefined ? { signal: input.signal } : undefined)
  if (!result.ok) throw new GitError(result.summary === '' ? '读取提交文件失败' : `读取提交文件失败：${result.summary}`, { code: 'commit-files-failed' })
  return { hash: commit, files: parseNameStatus(result.stdout) }
}

/**
 * 读取一次提交中某个文件的补丁（只读展示，流式截断防止大文件撑爆内存）。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {{ commit: string, path: string, isMerge?: boolean, signal?: AbortSignal }} input 请求参数。
 * @returns {Promise<object>} 补丁内容。
 */
export async function readCommitFileDiff(git, repository, input) {
  const commit = assertCommitHash(input.commit)
  if (typeof input.path !== 'string' || input.path.trim() === '') throw new GitError('缺少文件路径', { code: 'path-required' })
  const args = ['show', '--pretty=format:', '--no-color', '--no-ext-diff']
  if (input.isMerge === true) args.push('-m', '--first-parent')
  args.push(commit, '--', input.path)
  const result = typeof git.streamHead === 'function'
    ? await git.streamHead(repository, args, { maxChars: DIFF_MAX_CHARS, signal: input.signal })
    : await git.safe(repository, args, input.signal !== undefined ? { signal: input.signal } : undefined)
  if (!result.ok) throw new GitError(result.summary === '' ? '读取提交差异失败' : `读取提交差异失败：${result.summary}`, { code: 'commit-diff-failed' })
  let text = result.stdout
  const truncated = result.truncated === true || text.length > DIFF_MAX_CHARS
  if (truncated) text = `${text.slice(0, DIFF_MAX_CHARS)}\n\n… 差异过长，已截断显示`
  const counts = countDiffLines(text)
  return { text, added: counts.added, removed: counts.removed, truncated, commit, path: input.path }
}
