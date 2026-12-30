/**
 * 部分暂存（Hunk / 行级）的补丁构造与执行。
 *
 * 补丁文本直接来自 `git diff`（保留行尾空白、CRLF 与 "\ No newline at end of file"
 * 标记），只做「增行转上下文 / 删行保留或转换」的最小改写，再通过 stdin 交给
 * `git apply`，从不写临时文件、也不拼 shell。
 */

import { GitError } from './git.js'

/** 文件级头部行的前缀（`diff --git`、`---`、`+++`、`index` 等）。 */
const HEADER_PREFIXES = ['diff --git ', 'index ', '--- ', '+++ ', 'new file mode', 'deleted file mode', 'old mode', 'new mode', 'similarity index', 'rename from', 'rename to', 'copy from', 'copy to']

/**
 * 拆分单文件 diff 的头部与各 hunk。
 * @param {string} diffText `git diff` 输出（单文件）。
 * @returns {{ header: string[], hunks: { header: string, lines: string[], index: number }[] }} 结构。
 */
export function splitDiff(diffText) {
  const header = []
  const hunks = []
  let current = null
  for (const line of String(diffText ?? '').split('\n')) {
    if (line.startsWith('@@')) {
      current = { header: line, lines: [], index: hunks.length }
      hunks.push(current)
      continue
    }
    if (current === null) {
      header.push(line)
      continue
    }
    current.lines.push(line)
  }
  // 末尾的空串来自最后一行换行，去掉以免多出一个空上下文行。
  for (const hunk of hunks) {
    if (hunk.lines.length > 0 && hunk.lines[hunk.lines.length - 1] === '') hunk.lines.pop()
  }
  while (header.length > 0 && header[header.length - 1] === '') header.pop()
  return { header, hunks }
}

/**
 * 判断一行是否属于文件级头部。
 * @param {string} line 行。
 * @returns {boolean} 是否头部。
 */
export function isHeaderLine(line) {
  return HEADER_PREFIXES.some(prefix => line.startsWith(prefix))
}

/**
 * 生成整块补丁（暂存 / 取消暂存 / 丢弃都用它）。
 * @param {{ header: string[], hunks: object[] }} diff 拆好的 diff。
 * @param {number} hunkIndex hunk 序号。
 * @returns {{ text: string, header: string }} 补丁文本与该 hunk 的头部行。
 */
export function buildHunkPatch(diff, hunkIndex) {
  const hunk = diff.hunks[hunkIndex]
  if (hunk === undefined) throw new GitError('该代码块已不存在，请刷新后重试', { code: 'patch-stale' })
  const parts = [...diff.header, hunk.header, ...hunk.lines]
  return { text: `${parts.join('\n')}\n`, header: hunk.header }
}

/**
 * 按选中行生成补丁。
 *
 * 规则（与 git apply 的正/反向语义配套）：
 * - 正向（未暂存 → 暂存）：未选中的 `+` 行移除，未选中的 `-` 行改为上下文行；
 * - 反向（已暂存 → 取消暂存）：未选中的 `+` 行改为上下文行，未选中的 `-` 行移除。
 * 两种情况都不动 hunk 起始行号，配合 `--recount` 由 git 重算行数。
 * @param {{ header: string[], hunks: object[] }} diff 拆好的 diff。
 * @param {number} hunkIndex hunk 序号。
 * @param {number[]} selected 选中的行号（hunk 内下标）。
 * @param {{ reverse: boolean }} options 是否反向。
 * @returns {{ text: string, header: string, changed: number }} 补丁文本、hunk 头与改动行数。
 */
export function buildLinesPatch(diff, hunkIndex, selected, options) {
  const hunk = diff.hunks[hunkIndex]
  if (hunk === undefined) throw new GitError('该代码块已不存在，请刷新后重试', { code: 'patch-stale' })
  const wanted = new Set(selected)
  const lines = []
  let changed = 0
  let hasContext = false
  let lastDropped = false
  hunk.lines.forEach((line, index) => {
    const marker = line[0]
    if (marker === '\\') {
      if (!lastDropped) lines.push(line)
      lastDropped = false
      return
    }
    if (marker !== '+' && marker !== '-') {
      lines.push(line)
      hasContext = true
      lastDropped = false
      return
    }
    if (wanted.has(index)) {
      lines.push(line)
      changed += 1
      lastDropped = false
      return
    }
    if (options.reverse === true) {
      // 反向补丁：未选中的 `+` 变上下文，未选中的 `-` 丢弃。
      if (marker === '+') {
        lines.push(` ${line.slice(1)}`)
        hasContext = true
        lastDropped = false
      } else {
        lastDropped = true
      }
      return
    }
    // 正向补丁：未选中的 `-` 变上下文，未选中的 `+` 丢弃。
    if (marker === '-') {
      lines.push(` ${line.slice(1)}`)
      hasContext = true
      lastDropped = false
    } else {
      lastDropped = true
    }
  })
  if (changed === 0) throw new GitError('没有选中任何可操作的改动行', { code: 'patch-empty' })
  let header = diff.header.slice()
  let hunkHeader = hunk.header
  if (hasContext) {
    if (options.reverse === true && header.some(line => line.startsWith('new file mode') || line === '--- /dev/null')) {
      const targetLine = header.find(line => line.startsWith('+++ b/'))
      const targetPath = targetLine === undefined ? '' : targetLine.slice('+++ b/'.length)
      if (targetPath !== '') {
        header = header
          .filter(line => !line.startsWith('new file mode') && !line.startsWith('index '))
          .map(line => (line === '--- /dev/null' ? `--- a/${targetPath}` : line))
        hunkHeader = hunkHeader.replace(/^@@ -0,0 /, '@@ -1,0 ')
      }
    } else if (options.reverse !== true && header.some(line => line.startsWith('deleted file mode') || line === '+++ /dev/null')) {
      const sourceLine = header.find(line => line.startsWith('--- a/'))
      const sourcePath = sourceLine === undefined ? '' : sourceLine.slice('--- a/'.length)
      if (sourcePath !== '') {
        header = header
          .filter(line => !line.startsWith('deleted file mode') && !line.startsWith('index '))
          .map(line => (line === '+++ /dev/null' ? `+++ b/${sourcePath}` : line))
        hunkHeader = hunkHeader.replace(/ \+0,0 @@/, ' +1,0 @@')
      }
    }
  }
  const parts = [...header, hunkHeader, ...lines]
  return { text: `${parts.join('\n')}\n`, header: hunk.header, changed }
}

/**
 * 把补丁交给 git apply。
 * @param {ReturnType<import('./git.js').createGitRunner>} git 执行器。
 * @param {string} repository 仓库真实路径。
 * @param {string} text 补丁文本。
 * @param {{ action: 'stage' | 'unstage' | 'discard', lines?: boolean }} options 动作。
 * @returns {Promise<{ output: string }>} 执行结果。
 */
export async function applyPatch(git, repository, text, options) {
  const args = ['apply']
  if (options.action === 'stage') args.push('--cached')
  if (options.action === 'unstage' || options.action === 'discard') args.push('--reverse')
  if (options.action === 'unstage') args.push('--cached')
  if (options.lines === true) args.push('--unidiff-zero')
  args.push('--recount', '-')
  const result = await git.applyInput(repository, args, text, { timeoutMs: 120_000 })
  if (result.ok) return { output: result.stdout.trim() }
  const summary = result.summary === '' ? 'git apply 失败' : result.summary
  throw new GitError(`应用补丁失败：${summary}。已保持文件原样，请刷新后重试。`, { code: 'patch-failed', summary })
}
