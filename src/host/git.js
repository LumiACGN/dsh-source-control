/**
 * Git 命令执行器。
 *
 * 约定：
 * - 只使用参数数组调用 `execFile`，不拼接 shell 字符串，避免命令注入；
 * - 固定带上 `-c core.quotepath=false`，保证中文/非 ASCII 路径不被转义；
 * - 统一关闭交互式凭据提示，避免操作挂起。
 */

import { execFile, spawn } from 'node:child_process'

/** 单次命令的输出上限：大仓库的 diff/status 也能容纳。 */
const MAX_BUFFER_BYTES = 32 * 1024 * 1024
/** 默认超时：拉取/推送等网络操作由调用方单独放大。 */
const DEFAULT_TIMEOUT_MS = 120_000

/** Git 调用失败的结构化错误，`stderr` 保留原始报错摘要。 */
export class GitError extends Error {
  /**
   * @param {string} message 面向用户的摘要。
   * @param {object} [details] 原始报错信息。
   * @param {string} [details.code] 错误码。
   * @param {string[]} [details.args] 失败的 git 子命令参数。
   * @param {string} [details.stdout] 标准输出。
   * @param {string} [details.stderr] 标准错误。
   * @param {string} [details.summary] 截断后的 stderr 摘要。
   */
  constructor(message, { code = 'git-failed', args = [], stdout = '', stderr = '', summary = '' } = {}) {
    super(message)
    this.name = 'GitError'
    this.code = code
    this.args = args
    this.stdout = stdout
    this.stderr = stderr
    this.summary = summary
  }
}

/**
 * 把 stderr 压成一行可直接展示的摘要。
 * @param {string} stderr 原始标准错误。
 * @param {number} [limit] 最大字符数。
 * @returns {string} 摘要文本。
 */
function summarizeStderr(stderr, limit = 400) {
  const lines = String(stderr ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('hint:'))
  const text = lines.join(' ')
  if (text.length === 0) return ''
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

/** 可能把 Git 重定向到错误仓库的环境变量，子进程一律剥离。 */
const STRIPPED_GIT_ENV_VARS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
]

/**
 * 构造干净的 Git 子进程环境变量。
 * @param {Record<string, string>} [extra] 额外覆盖。
 * @returns {NodeJS.ProcessEnv} 环境变量对象。
 */
export function gitEnvironment(extra = {}) {
  const env = { ...process.env }
  for (const key of STRIPPED_GIT_ENV_VARS) delete env[key]
  return {
    ...env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    ...extra,
  }
}

/**
 * 创建绑定到某个配置的 git 执行器。
 * @param {{ timeoutMs?: number }} [options]
 * @returns {{ run: Function, safe: Function, invoke: Function, applyInput: Function }} 执行器。
 */
export function createGitRunner(options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  /**
   * 执行一条 git 子命令。
   * @param {string} cwd 仓库目录。
   * @param {string[]} args 子命令参数。
   * @param {{ timeoutMs?: number, env?: Record<string, string> }} [runOptions]
   * @returns {Promise<{ error: Error | null, stdout: string, stderr: string, args: string[] }>} 原始结果。
   */
  function invoke(cwd, args, runOptions = {}) {
    const fullArgs = ['-c', 'core.quotepath=false', ...args]
    return new Promise((resolve) => {
      execFile(
        'git',
        fullArgs,
        {
          cwd,
          timeout: runOptions.timeoutMs ?? timeoutMs,
          maxBuffer: MAX_BUFFER_BYTES,
          windowsHide: true,
          encoding: 'utf8',
          env: gitEnvironment(runOptions.env),
        },
        (error, stdout, stderr) => {
          resolve({
            error: error ?? null,
            stdout: typeof stdout === 'string' ? stdout : '',
            stderr: typeof stderr === 'string' ? stderr : '',
            args: fullArgs,
          })
        },
      )
    })
  }

  /**
   * 执行并要求成功，失败抛出 {@link GitError}。
   * @param {string} cwd 仓库目录。
   * @param {string[]} args 子命令参数。
   * @param {{ timeoutMs?: number, fallbackMessage?: string }} [runOptions]
   * @returns {Promise<string>} 标准输出。
   */
  async function run(cwd, args, runOptions = {}) {
    const result = await invoke(cwd, args, runOptions)
    if (result.error === null) return result.stdout
    const summary = summarizeStderr(result.stderr)
    const killed = result.error.killed === true
    const message = killed
      ? `git ${args[0] ?? ''} 执行超时`
      : `${runOptions.fallbackMessage ?? 'git 执行失败'}${summary === '' ? '' : `：${summary}`}`
    throw new GitError(message, {
      code: killed ? 'git-timeout' : 'git-failed',
      args: result.args,
      stdout: result.stdout,
      stderr: result.stderr,
      summary,
    })
  }

  /**
   * 执行但允许失败，返回成败与输出。
   * @param {string} cwd 仓库目录。
   * @param {string[]} args 子命令参数。
   * @param {{ timeoutMs?: number }} [runOptions]
   * @returns {Promise<{ ok: boolean, stdout: string, stderr: string, summary: string }>} 结果。
   */
  async function safe(cwd, args, runOptions = {}) {
    const result = await invoke(cwd, args, runOptions)
    return {
      ok: result.error === null,
      stdout: result.stdout,
      stderr: result.stderr,
      summary: summarizeStderr(result.stderr),
    }
  }

  /**
   * 把一段文本通过 stdin 交给 git（补丁只能这样传，避免写临时文件或拼 shell）。
   * @param {string} cwd 仓库目录。
   * @param {string[]} args 子命令参数。
   * @param {string} input 写入 stdin 的内容。
   * @param {{ timeoutMs?: number }} [runOptions]
   * @returns {Promise<{ ok: boolean, stdout: string, stderr: string, summary: string }>} 结果。
   */
  function applyInput(cwd, args, input, runOptions = {}) {
    const fullArgs = ['-c', 'core.quotepath=false', ...args]
    return new Promise((resolve) => {
      let settled = false
      const finish = result => {
        if (settled) return
        settled = true
        resolve(result)
      }
      const child = spawn('git', fullArgs, {
        cwd,
        windowsHide: true,
        env: gitEnvironment(),
      })
      let stdout = ''
      let stderr = ''
      let stdoutBytes = 0
      let stderrBytes = 0
      let overflow = false
      const timer = setTimeout(() => {
        child.kill()
        finish({ ok: false, stdout, stderr: stderr === '' ? 'git apply 执行超时' : stderr, summary: 'git apply 执行超时' })
      }, runOptions.timeoutMs ?? timeoutMs)
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', chunk => {
        stdoutBytes += Buffer.byteLength(chunk, 'utf8')
        if (stdoutBytes > MAX_BUFFER_BYTES) {
          if (!overflow) {
            overflow = true
            clearTimeout(timer)
            child.kill()
            finish({ ok: false, stdout, stderr, summary: 'git apply 输出超出上限' })
          }
          return
        }
        stdout += chunk
      })
      child.stderr.on('data', chunk => {
        stderrBytes += Buffer.byteLength(chunk, 'utf8')
        if (stderrBytes > MAX_BUFFER_BYTES) {
          if (!overflow) {
            overflow = true
            clearTimeout(timer)
            child.kill()
            finish({ ok: false, stdout, stderr, summary: 'git apply 输出超出上限' })
          }
          return
        }
        stderr += chunk
      })
      child.on('error', (error) => {
        clearTimeout(timer)
        finish({ ok: false, stdout, stderr, summary: error.message })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        finish({ ok: code === 0, stdout, stderr, summary: summarizeStderr(stderr) })
      })
      child.stdin.on('error', () => {})
      child.stdin.end(input, 'utf8')
    })
  }

  return { invoke, run, safe, applyInput }
}
