/**
 * 与系统交互的小动作：在文件管理器里定位、用外部编辑器打开、写入 .gitignore。
 *
 * 全部使用参数数组调用（不经 shell），编辑器只认白名单里的 GUI 可执行文件，
 * 找不到时回退系统默认程序；路径由调用方先做过仓库边界校验。
 */

import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 支持的外部编辑器（按优先级）。 */
export const EDITORS = ['cursor', 'code']

/**
 * 启动一个程序（不等待其窗口生命周期，只在启动失败时返回 false）。
 * @param {string} command 可执行文件。
 * @param {string[]} args 参数数组。
 * @returns {Promise<boolean>} 是否成功启动。
 */
function launch(command, args) {
  return new Promise((resolve) => {
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      resolve(value)
    }
    try {
      const child = execFile(command, args, { windowsHide: true, timeout: 15000 }, (error) => {
        finish(error === null || error === undefined || error.code === null)
      })
      child.on('error', () => finish(false))
      child.unref?.()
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
  const product = id === 'cursor' ? 'Cursor' : 'Code'
  if (process.platform === 'win32') {
    const roots = [env.LOCALAPPDATA, env.ProgramFiles, env['ProgramFiles(x86)']].filter(root => typeof root === 'string' && root !== '')
    const list = []
    for (const root of roots) {
      if (id === 'cursor') list.push(path.win32.join(root, 'Programs', 'cursor', 'Cursor.exe'))
      list.push(path.win32.join(root, 'Programs', id === 'cursor' ? 'Cursor' : 'Microsoft VS Code', `${product}.exe`))
      if (id === 'code') list.push(path.win32.join(root, 'Microsoft VS Code', 'Code.exe'))
      if (id === 'cursor') list.push(path.win32.join(root, 'Cursor', 'Cursor.exe'))
    }
    return [...new Set(list)]
  }
  if (process.platform === 'darwin') {
    return id === 'cursor'
      ? ['/Applications/Cursor.app/Contents/MacOS/Cursor']
      : ['/Applications/Visual Studio Code.app/Contents/MacOS/Visual Studio Code']
  }
  return id === 'cursor'
    ? ['/usr/bin/cursor', '/usr/local/bin/cursor', '/opt/cursor/cursor']
    : ['/usr/bin/code', '/usr/local/bin/code', '/snap/bin/code']
}

/**
 * 在 PATH 上找编辑器的启动器（Windows 是 `.cmd`，类 Unix 是软链脚本）。
 * @param {string} id 编辑器 id。
 * @param {NodeJS.ProcessEnv} env 环境变量。
 * @returns {Promise<string | null>} 找到的路径。
 */
async function findOnPath(id, env) {
  const entries = String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(entry => entry !== '')
  const suffixes = process.platform === 'win32' ? ['.cmd', '.exe', ''] : ['']
  for (const directory of entries) {
    for (const suffix of suffixes) {
      const candidate = path.join(directory, `${id}${suffix}`)
      const accessible = await fs.access(candidate, constants.X_OK).then(() => true, () => false)
      if (accessible) return candidate
    }
  }
  return null
}

/**
 * 从启动器目录向上找真正的 GUI 可执行文件（如 `bin\code.cmd` → `Code.exe`）。
 * @param {string} shimPath 启动器路径。
 * @param {string} exeName 可执行文件名。
 * @returns {Promise<string | null>} 找到的路径。
 */
async function executableNearShim(shimPath, exeName) {
  let directory = path.dirname(shimPath)
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = path.join(directory, exeName)
    const accessible = await fs.access(candidate, constants.X_OK).then(() => true, () => false)
    if (accessible) return candidate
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
  return executableNearShim(shim, id === 'cursor' ? 'Cursor.exe' : 'Code.exe')
}

/**
 * 找出当前系统可用的编辑器。
 * @param {NodeJS.ProcessEnv} [env] 环境变量。
 * @returns {Promise<Record<'cursor' | 'code', string | null>>} id → 可执行文件路径。
 */
export async function detectEditors(env = process.env) {
  const found = {}
  for (const id of EDITORS) found[id] = await resolveEditor(id, env)
  return found
}

/**
 * 在系统文件管理器中定位一个文件。
 * @param {string} absolutePath 文件绝对路径。
 * @returns {Promise<boolean>} 是否成功启动。
 */
export async function revealPath(absolutePath) {
  if (process.platform === 'win32') return launch('explorer.exe', [`/select,${path.win32.normalize(absolutePath)}`])
  if (process.platform === 'darwin') return launch('open', ['-R', absolutePath])
  return launch('xdg-open', [path.dirname(absolutePath)])
}

/**
 * 用系统默认程序打开文件。
 * @param {string} absolutePath 文件绝对路径。
 * @returns {Promise<boolean>} 是否成功启动。
 */
export async function openWithSystem(absolutePath) {
  if (process.platform === 'win32') return launch('explorer.exe', [path.win32.normalize(absolutePath)])
  if (process.platform === 'darwin') return launch('open', [absolutePath])
  return launch('xdg-open', [absolutePath])
}

/**
 * 用外部编辑器打开文件，找不到指定编辑器时回退系统默认程序。
 * @param {string} absolutePath 文件绝对路径。
 * @param {'auto' | 'cursor' | 'code' | 'system'} preference 偏好。
 * @returns {Promise<{ used: string, executable: string | null }>} 实际使用的方式。
 */
export async function openInEditor(absolutePath, preference) {
  if (preference !== 'system') {
    const detected = await detectEditors()
    const order = preference === 'auto' ? EDITORS : [preference]
    for (const id of order) {
      const executable = detected[id]
      if (executable !== null && executable !== undefined) {
        const ok = await launch(executable, [absolutePath])
        if (ok) return { used: id, executable }
      }
    }
  }
  const ok = await openWithSystem(absolutePath)
  return { used: 'system', executable: ok ? null : null }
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
