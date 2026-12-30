/**
 * 与系统交互的小动作：在文件管理器里定位、用外部编辑器打开、写入 .gitignore。
 *
 * 全部使用参数数组调用（不经 shell）。编辑器只认白名单里的真实 GUI 可执行文件：
 * 用户明确指定编辑器时绝不静默回退到别的编辑器或系统默认程序，找不到就报错。
 */

import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ScopeError } from './scope.js'

/** 支持的外部编辑器（按自动模式的优先级）。 */
export const EDITORS = ['cursor', 'vscode']

/** 编辑器 → 启动器名 / 真实可执行文件名 / 安装目录名。 */
const EDITOR_INFO = {
  cursor: { launcher: 'cursor', exe: 'Cursor.exe', product: 'Cursor', label: 'Cursor' },
  vscode: { launcher: 'code', exe: 'Code.exe', product: 'Microsoft VS Code', label: 'VS Code' },
}

/**
 * 给 GUI 子进程准备干净的环境。
 *
 * DSH 宿主环境里可能带 `ELECTRON_RUN_AS_NODE=1`：VS Code / Cursor 本身是 Electron
 * 应用，继承后会被当成纯 Node 跑、瞬间退出且不显示窗口，因此必须剔除。
 * @returns {NodeJS.ProcessEnv} 可用于启动桌面程序的 env。
 */
export function guestEnvironment() {
  const env = { ...process.env }
  for (const key of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE', 'ELECTRON_RUN_AS_NODE_ORIGINAL_PATH', 'NODE_OPTIONS', 'NODE_PATH']) {
    delete env[key]
  }
  return env
}

/**
 * 把 Windows 路径转成 Explorer 能吃的目标串。
 *
 * 与 DSH 自带的 `@deepseek-ai/dsh-native-command` 同一套算法：Explorer 会把裸路径里的
 * 逗号、等号当分隔符解析，直接喂 `D:\a\b` 只会打开「此电脑」，所以必须先转成 `file:///`
 * URI 并转义 `,` `=`；非 ASCII 字符则还原成字面量（Explorer 处理百分号转义的中文会出错）。
 * @param {string} windowsPath 已规范化的 Windows 绝对路径。
 * @returns {string} Explorer 的目标串。
 */
export function explorerTarget(windowsPath) {
  const href = pathToFileURL(windowsPath, { windows: true }).href
  return href
    .replace(/(?:%[89A-F][0-9A-F])+/gi, escaped => decodeURIComponent(escaped))
    .replaceAll(',', '%2C')
    .replaceAll('=', '%3D')
}

/**
 * 启动一个桌面程序。
 *
 * GUI 程序不会常驻在父进程的 stdio 上：这里等约 1.2 秒——期间收到 `error` 事件，
 * 或对方以非零码退出，都算失败；其余情况视为已启动。`explorer.exe /select` 正常
 * 打开也会返回退出码 1，调用方可传 `ignoreExitCode` 跳过该判断。
 * @param {string} command 可执行文件。
 * @param {string[]} args 参数数组。
 * @param {{ hide?: boolean, ignoreExitCode?: boolean, waitMs?: number }} [options] 选项。
 * @returns {Promise<{ ok: boolean, reason?: string }>} 启动结果。
 */
function launch(command, args, options = {}) {
  return new Promise((resolve) => {
    let settled = false
    let stderr = ''
    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        child.stderr?.destroy()
        child.unref()
      } catch {
        // 已经退出时 unref 可能抛错，忽略。
      }
      resolve(result)
    }
    let child
    let timer
    try {
      child = spawn(command, args, {
        // SW_HIDE 会连资源管理器的文件夹窗口一起隐藏，只有编辑器能用。
        windowsHide: options.hide !== false,
        detached: true,
        stdio: ['ignore', 'ignore', 'pipe'],
        env: guestEnvironment(),
      })
    } catch (error) {
      resolve({ ok: false, reason: error instanceof Error ? error.message : String(error) })
      return
    }
    const STDERR_CAP = 16 * 1024
    let stderrBytes = 0
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk) => {
      if (stderrBytes >= STDERR_CAP) return
      const bytes = Buffer.byteLength(chunk, 'utf8')
      if (stderrBytes + bytes > STDERR_CAP) {
        const room = STDERR_CAP - stderrBytes
        stderr += Buffer.from(chunk, 'utf8').subarray(0, room).toString('utf8')
        stderrBytes = STDERR_CAP
        return
      }
      stderrBytes += bytes
      stderr += chunk
    })
    child.on('error', (error) => finish({ ok: false, reason: error.message }))
    child.on('exit', (code) => {
      if (options.ignoreExitCode === true) {
        finish({ ok: true })
        return
      }
      if (code === 0 || code === null) {
        finish({ ok: true })
        return
      }
      finish({ ok: false, reason: (stderr.trim() === '' ? `退出码 ${code}` : stderr.trim()).slice(0, 300) })
    })
    // 仍在运行说明窗口已经起来了；不等它退出。
    timer = setTimeout(() => finish({ ok: true }), options.waitMs ?? 1200)
  })
}

/**
 * 各编辑器的候选可执行文件。
 * @param {string} id 编辑器 id。
 * @param {NodeJS.ProcessEnv} [env] 环境变量。
 * @returns {string[]} 候选路径。
 */
function editorCandidates(id, env = process.env) {
  const info = EDITOR_INFO[id]
  if (process.platform === 'win32') {
    const roots = [env.LOCALAPPDATA, env.ProgramFiles, env['ProgramFiles(x86)']].filter(root => typeof root === 'string' && root !== '')
    const list = []
    for (const root of roots) {
      list.push(path.win32.join(root, 'Programs', info.product, info.exe))
      list.push(path.win32.join(root, info.product, info.exe))
    }
    return [...new Set(list)]
  }
  if (process.platform === 'darwin') {
    return [`/Applications/${info.product}.app/Contents/MacOS/${info.product}`]
  }
  return [`/usr/bin/${info.launcher}`, `/usr/local/bin/${info.launcher}`, `/snap/bin/${info.launcher}`, `/opt/${id}/${info.launcher}`]
}

/**
 * 判断候选路径是否为真实可执行文件（避免 Windows 下把同名目录当成启动器）。
 * @param {string} candidate 路径。
 * @returns {Promise<boolean>} 是否为可执行文件。
 */
async function isExecutableFile(candidate) {
  const stats = await fs.stat(candidate).catch(() => null)
  if (stats === null || !stats.isFile()) return false
  return fs.access(candidate, constants.X_OK).then(() => true, () => false)
}

/**
 * 在 PATH 上找出所有匹配的编辑器启动器（避免排在前面的 Cursor `code.cmd` 遮蔽真正的 VS Code）。
 * @param {string} id 编辑器 id。
 * @param {NodeJS.ProcessEnv} env 环境变量。
 * @returns {Promise<string[]>} 匹配的启动器路径列表。
 */
async function findAllOnPath(id, env) {
  const entries = String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(entry => entry !== '')
  const suffixes = process.platform === 'win32' ? ['.cmd', '.exe', ''] : ['']
  const launcher = EDITOR_INFO[id].launcher
  const matches = []
  const seen = new Set()
  for (const directory of entries) {
    for (const suffix of suffixes) {
      const candidate = path.join(directory, `${launcher}${suffix}`)
      const key = process.platform === 'win32' ? candidate.toLowerCase() : candidate
      if (seen.has(key)) continue
      if (await isExecutableFile(candidate)) {
        seen.add(key)
        matches.push(candidate)
      }
    }
  }
  return matches
}

/**
 * 从启动器目录向上找真正的 GUI 可执行文件（大小写不敏感，兼容不同安装目录名）。
 * @param {string} shimPath 启动器路径。
 * @param {string} exeName 可执行文件名。
 * @returns {Promise<string | null>} 找到的路径。
 */
async function executableNearShim(shimPath, exeName) {
  const wanted = exeName.toLowerCase()
  let directory = path.dirname(shimPath)
  for (let depth = 0; depth < 6; depth += 1) {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isFile()) continue
      if (entry.name.toLowerCase() !== wanted) continue
      const candidate = path.join(directory, entry.name)
      if (await isExecutableFile(candidate)) return candidate
    }
    const parent = path.dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  return null
}

/**
 * 解析一个编辑器的实际可执行文件。
 * @param {string} id 编辑器 id。
 * @param {NodeJS.ProcessEnv} env 环境变量。
 * @returns {Promise<string | null>} 可执行文件路径。
 */
async function resolveEditor(id, env) {
  for (const candidate of editorCandidates(id, env)) {
    if (await isExecutableFile(candidate)) return candidate
  }
  const shims = await findAllOnPath(id, env)
  for (const shim of shims) {
    if (process.platform === 'win32') {
      // Windows 上只认真实 exe：从 .cmd 向上找，找不到就继续检查下一个 PATH 候选。
      const realExe = await executableNearShim(shim, EDITOR_INFO[id].exe)
      if (realExe !== null) return realExe
      continue
    }
    const target = await fs.realpath(shim).catch(() => shim)
    // 防止类 Unix 下 Cursor 提供的 `code` 软链劫持 VS Code 探测。
    if (id === 'vscode' && target.toLowerCase().includes('cursor')) continue
    return shim
  }
  return null
}

/** 编辑器探测结果缓存（60s TTL，仅用于默认 process.env，避免每次打开文件重扫 PATH）。 */
const EDITOR_CACHE_TTL_MS = 60_000
let editorCache = { value: null, expiresAt: 0 }

/**
 * 找出当前系统可用的编辑器。
 * @param {NodeJS.ProcessEnv} [env] 环境变量。
 * @returns {Promise<Record<'cursor' | 'vscode', string | null>>} id → 可执行文件路径。
 */
export async function detectEditors(env = process.env) {
  const isDefaultEnv = env === process.env
  if (isDefaultEnv && editorCache.value !== null && Date.now() < editorCache.expiresAt) {
    return { ...editorCache.value }
  }
  const found = {}
  for (const id of EDITORS) found[id] = await resolveEditor(id, env)
  if (isDefaultEnv) {
    editorCache = { value: found, expiresAt: Date.now() + EDITOR_CACHE_TTL_MS }
  }
  return { ...found }
}

/**
 * 取 Electron 的 shell（仅当宿主运行在 Electron 主进程里）。
 * @returns {Promise<{ showItemInFolder: (target: string) => void, openPath: (target: string) => Promise<string> } | null>} shell 或 null。
 */
async function electronShell() {
  if (process.versions.electron === undefined) return null
  // 只有 Electron 主进程里 shell 才真正生效；utility / renderer 进程里调用会静默无效。
  if (process.type !== undefined && process.type !== 'browser') return null
  const hasShell = mod => typeof mod?.shell?.showItemInFolder === 'function' || typeof mod?.shell?.trashItem === 'function'
  try {
    const module = await import('electron')
    if (hasShell(module)) return module.shell
  } catch {
    // 继续用 createRequire 兜底。
  }
  try {
    const { createRequire } = await import('node:module')
    const require = createRequire(import.meta.url)
    const module = require('electron')
    if (hasShell(module)) return module.shell
  } catch {
    // 没有可用的 Electron shell。
  }
  return null
}

/**
 * 尝试将文件或目录移入操作系统回收站（仅在 Electron 主进程原生可用，零额外子进程）。
 * @param {string} absolutePath 绝对路径。
 * @returns {Promise<{ ok: boolean, via: 'trash' | 'none' }>} 是否已移入回收站。
 */
export async function trashPath(absolutePath) {
  const shell = await electronShell()
  if (shell === null || typeof shell.trashItem !== 'function') {
    return { ok: false, via: 'none' }
  }
  try {
    await shell.trashItem(absolutePath)
    return { ok: true, via: 'trash' }
  } catch {
    return { ok: false, via: 'none' }
  }
}

/**
 * 打开一个目录（系统文件管理器）。
 * @param {string} directory 目录绝对路径。
 * @returns {Promise<boolean>} 是否成功。
 */
async function openDirectory(directory) {
  const shell = await electronShell()
  if (shell !== null && typeof shell.openPath === 'function') {
    const failure = await shell.openPath(directory).catch(() => 'shell 调用失败')
    if (failure === '') return true
  }
  if (process.platform === 'win32') {
    return (await explorerLaunch([explorerTarget(path.win32.resolve(directory))])).ok
  }
  if (process.platform === 'darwin') return (await launch('open', [directory])).ok
  return (await launch('xdg-open', [directory])).ok
}

/**
 * 交给资源管理器处理一个目标（URI 或 `/select,` + URI）。
 *
 * 资源管理器把请求转交给已运行的 shell 进程后自身以退出码 1 结束，这是正常交接，
 * 不能当失败；同时不能给它 SW_HIDE，否则文件夹窗口也被隐藏。
 * @param {string[]} args 参数数组。
 * @returns {Promise<{ ok: boolean, reason?: string }>} 结果。
 */
function explorerLaunch(args) {
  return launch('explorer.exe', args, { hide: false, ignoreExitCode: true })
}

/**
 * 在系统文件管理器中定位一个文件；文件已不存在时打开其父目录。
 * @param {string} absolutePath 文件绝对路径。
 * @returns {Promise<{ ok: boolean, via: 'electron' | 'explorer' | 'open' | 'xdg-open' | 'parent', reason?: string }>} 结果。
 */
export async function revealPath(absolutePath) {
  const target = process.platform === 'win32' ? path.win32.resolve(absolutePath) : absolutePath
  if (target.includes('"') || target.includes('\r') || target.includes('\n')) {
    return { ok: false, via: 'explorer', reason: '路径包含不允许的字符（引号或换行）' }
  }
  const exists = await fs.stat(target).then(() => true, () => false)
  if (!exists) {
    const parent = path.dirname(target)
    const opened = await openDirectory(parent)
    return { ok: opened, via: 'parent', reason: opened ? undefined : '目标文件不存在，且无法打开其所在目录' }
  }
  const shell = await electronShell()
  if (shell !== null) {
    shell.showItemInFolder(target)
    return { ok: true, via: 'electron' }
  }
  if (process.platform === 'win32') {
    // `/select,` 与目标必须分成两个参数，目标用 file URI（裸路径会被解析成「此电脑」）。
    const started = await explorerLaunch(['/select,', explorerTarget(target)])
    if (started.ok === true) return { ok: true, via: 'explorer' }
    return { ok: false, via: 'explorer', reason: `无法启动资源管理器：${started.reason ?? '未知原因'}` }
  }
  if (process.platform === 'darwin') {
    const started = await launch('open', ['-R', target])
    if (started.ok === true) return { ok: true, via: 'open' }
    return { ok: false, via: 'open', reason: `无法启动访达：${started.reason ?? '未知原因'}` }
  }
  const started = await launch('xdg-open', [path.dirname(target)])
  if (started.ok === true) return { ok: true, via: 'xdg-open' }
  return { ok: false, via: 'xdg-open', reason: `无法启动文件管理器：${started.reason ?? '未知原因'}` }
}

/**
 * 用系统默认程序打开文件。
 * @param {string} absolutePath 文件绝对路径。
 * @returns {Promise<boolean>} 是否成功启动。
 */
export async function openWithSystem(absolutePath) {
  const shell = await electronShell()
  if (shell !== null && typeof shell.openPath === 'function') {
    const failure = await shell.openPath(absolutePath).catch(() => 'shell 调用失败')
    if (failure === '') return true
  }
  if (process.platform === 'win32') {
    return (await explorerLaunch([explorerTarget(path.win32.resolve(absolutePath))])).ok
  }
  if (process.platform === 'darwin') return (await launch('open', [absolutePath])).ok
  return (await launch('xdg-open', [absolutePath])).ok
}

/**
 * 用外部编辑器打开文件。
 *
 * `auto` 会按 Cursor → VS Code → 系统默认程序依次尝试；用户明确指定某个编辑器时
 * **绝不回退**，找不到或启动失败都返回明确原因，由上层提示给用户。
 * @param {string} absolutePath 文件绝对路径。
 * @param {'auto' | 'cursor' | 'vscode' | 'system'} preference 偏好。
 * @returns {Promise<{ used: string, executable: string | null }>} 实际使用的方式。
 */
export async function openInEditor(absolutePath, preference) {
  if (preference === 'system') {
    const opened = await openWithSystem(absolutePath)
    if (opened !== true) throw new Error('无法用系统默认程序打开该文件')
    return { used: 'system', executable: null }
  }
  const detected = await detectEditors()
  if (preference === 'auto') {
    for (const id of EDITORS) {
      const executable = detected[id]
      if (executable === null || executable === undefined) continue
      if ((await launch(executable, [absolutePath])).ok === true) return { used: id, executable }
    }
    const opened = await openWithSystem(absolutePath)
    if (opened !== true) throw new Error('没有检测到 Cursor / VS Code，且无法用系统默认程序打开该文件')
    return { used: 'system', executable: null }
  }
  const info = EDITOR_INFO[preference]
  if (info === undefined) throw new Error(`不支持的编辑器偏好：${String(preference)}`)
  const executable = detected[preference]
  if (executable === null || executable === undefined) {
    const error = new Error(`没有找到 ${info.label} 的可执行文件（已检查常见安装目录与 PATH 上的 ${info.launcher} 启动器），请改选其他编辑器或改用系统默认程序`)
    error.code = 'editor-not-found'
    throw error
  }
  const started = await launch(executable, [absolutePath])
  if (started.ok !== true) {
    const error = new Error(`启动 ${info.label} 失败：${executable}（${started.reason ?? '未知原因'}）`)
    error.code = 'editor-launch-failed'
    throw error
  }
  return { used: preference, executable }
}

/**
 * 计算要写入 .gitignore 的规则。
 * @param {string} relativePath 仓库内相对路径（正斜杠）。
 * @param {'file' | 'extension'} mode 忽略方式。
 * @returns {string} 规则文本。
 */
export function ignorePattern(relativePath, mode) {
  if (mode === 'extension') {
    const extension = path.posix.extname(relativePath)
    if (extension === '') throw new ScopeError('该文件没有扩展名，无法按扩展名忽略', 'ignore-no-extension')
    return `*${extension}`
  }
  return relativePath.replace(/^\/+/, '')
}

/**
 * 往仓库根目录的 .gitignore 追加一条规则（已存在则跳过，保留原换行风格）。
 * @param {string} repositoryRoot 仓库真实路径。
 * @param {string} relativePath 仓库内相对路径（正斜杠）。
 * @param {'file' | 'extension'} mode 忽略方式。
 * @returns {Promise<{ pattern: string, added: boolean, alreadyExists: boolean }>} 写入结果。
 */
export async function addIgnoreRule(repositoryRoot, relativePath, mode) {
  const pattern = ignorePattern(relativePath, mode)
  const file = path.join(repositoryRoot, '.gitignore')
  const existing = await fs.readFile(file, 'utf8').catch(() => '')
  const eol = existing.includes('\r\n') ? '\r\n' : '\n'
  const lines = existing.split(/\r?\n/).map(line => line.trim())
  if (lines.includes(pattern)) return { pattern, added: false, alreadyExists: true }
  const base = existing === '' || existing.endsWith('\n') ? existing : `${existing}${eol}`
  await fs.writeFile(file, `${base}${pattern}${eol}`, 'utf8')
  return { pattern, added: true, alreadyExists: false }
}
