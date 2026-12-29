/**
 * 与系统交互的小动作：在文件管理器里定位、用外部编辑器打开、写入 .gitignore。
 *
 * 全部使用参数数组调用（不经 shell）。编辑器只认白名单里的真实 GUI 可执行文件：
 * 用户明确指定编辑器时绝不静默回退到别的编辑器或系统默认程序，找不到就报错。
 */

import { execFile, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 支持的外部编辑器（按自动模式的优先级）。 */
export const EDITORS = ['cursor', 'vscode']

/** 编辑器 → 启动器名 / 真实可执行文件名 / 安装目录名。 */
const EDITOR_INFO = {
  cursor: { launcher: 'cursor', exe: 'Cursor.exe', product: 'Cursor', label: 'Cursor' },
  vscode: { launcher: 'code', exe: 'Code.exe', product: 'Microsoft VS Code', label: 'VS Code' },
}

/**
 * 启动一个程序，只在启动失败时返回 false（GUI 程序的退出码不可作为成败依据）。
 * @param {string} command 可执行文件。
 * @param {string[]} args 参数数组。
 * @param {{ verbatim?: boolean }} [options] Windows 下是否原样传递参数串。
 * @returns {Promise<boolean>} 是否成功启动。
 */
function launch(command, args, options = {}) {
  return new Promise((resolve) => {
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      resolve(value)
    }
    try {
      const child = spawn(command, args, {
        windowsHide: true,
        windowsVerbatimArguments: options.verbatim === true,
        detached: true,
        stdio: 'ignore',
      })
      child.on('error', () => finish(false))
      child.on('spawn', () => finish(true))
      child.unref()
    } catch {
      finish(false)
    }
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
 * 在 PATH 上找编辑器的启动器（Windows 是 `.cmd`，类 Unix 是脚本或软链）。
 * @param {string} id 编辑器 id。
 * @param {NodeJS.ProcessEnv} env 环境变量。
 * @returns {Promise<string | null>} 找到的路径。
 */
async function findOnPath(id, env) {
  const entries = String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(entry => entry !== '')
  const suffixes = process.platform === 'win32' ? ['.cmd', '.exe', ''] : ['']
  const launcher = EDITOR_INFO[id].launcher
  for (const directory of entries) {
    for (const suffix of suffixes) {
      const candidate = path.join(directory, `${launcher}${suffix}`)
      const accessible = await fs.access(candidate, constants.X_OK).then(() => true, () => false)
      if (accessible) return candidate
    }
  }
  return null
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
      const accessible = await fs.access(candidate, constants.X_OK).then(() => true, () => false)
      if (accessible) return candidate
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
    const accessible = await fs.access(candidate, constants.X_OK).then(() => true, () => false)
    if (accessible) return candidate
  }
  const shim = await findOnPath(id, env)
  if (shim === null) return null
  if (process.platform !== 'win32') return shim
  // Windows 上只认真实 exe：从 .cmd 向上找，找不到就不冒险走 cmd 拼命令。
  return executableNearShim(shim, EDITOR_INFO[id].exe)
}

/**
 * 找出当前系统可用的编辑器。
 * @param {NodeJS.ProcessEnv} [env] 环境变量。
 * @returns {Promise<Record<'cursor' | 'vscode', string | null>>} id → 可执行文件路径。
 */
export async function detectEditors(env = process.env) {
  const found = {}
  for (const id of EDITORS) found[id] = await resolveEditor(id, env)
  return found
}

/**
 * 取 Electron 的 shell（仅当宿主运行在 Electron 主进程里）。
 * @returns {Promise<{ showItemInFolder: (target: string) => void, openPath: (target: string) => Promise<string> } | null>} shell 或 null。
 */
async function electronShell() {
  if (process.versions.electron === undefined) return null
  try {
    const module = await import('electron')
    if (typeof module?.shell?.showItemInFolder === 'function') return module.shell
  } catch {
    // 继续用 createRequire 兜底。
  }
  try {
    const { createRequire } = await import('node:module')
    const require = createRequire(import.meta.url)
    const module = require('electron')
    if (typeof module?.shell?.showItemInFolder === 'function') return module.shell
  } catch {
    // 没有可用的 Electron shell。
  }
  return null
}

/**
 * 打开一个目录（系统文件管理器）。
 * @param {string} directory 目录绝对路径。
 * @returns {Promise<boolean>} 是否成功。
 */
async function openDirectory(directory) {
  const shell = await electronShell()
  if (shell !== null && typeof shell.openPath === 'function') {
    const failure = await shell.openPath(directory)
    if (failure === '') return true
  }
  if (process.platform === 'win32') return launch('explorer.exe', [path.win32.resolve(directory)])
  if (process.platform === 'darwin') return launch('open', [directory])
  return launch('xdg-open', [directory])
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
    // explorer.exe 正常打开时也常返回退出码 1，因此只看 spawn 是否成功。
    const started = await launch('explorer.exe', [`/select,${target}`], { verbatim: true })
    return started ? { ok: true, via: 'explorer' } : { ok: false, via: 'explorer', reason: '无法启动 explorer.exe' }
  }
  if (process.platform === 'darwin') {
    const started = await launch('open', ['-R', target])
    return started ? { ok: true, via: 'open' } : { ok: false, via: 'open', reason: '无法启动 open -R' }
  }
  const started = await launch('xdg-open', [path.dirname(target)])
  return started ? { ok: true, via: 'xdg-open' } : { ok: false, via: 'xdg-open', reason: '无法启动 xdg-open' }
}

/**
 * 用系统默认程序打开文件。
 * @param {string} absolutePath 文件绝对路径。
 * @returns {Promise<boolean>} 是否成功启动。
 */
export async function openWithSystem(absolutePath) {
  const shell = await electronShell()
  if (shell !== null && typeof shell.openPath === 'function') {
    const failure = await shell.openPath(absolutePath)
    if (failure === '') return true
  }
  if (process.platform === 'win32') return launch('explorer.exe', [path.win32.resolve(absolutePath)])
  if (process.platform === 'darwin') return launch('open', [absolutePath])
  return launch('xdg-open', [absolutePath])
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
      if (await launch(executable, [absolutePath])) return { used: id, executable }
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
  if (!(await launch(executable, [absolutePath]))) {
    const error = new Error(`启动 ${info.label} 失败：${executable}`)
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
    if (extension === '') throw new Error('该文件没有扩展名，无法按扩展名忽略')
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
