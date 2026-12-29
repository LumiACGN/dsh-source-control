/**
 * 桌面打开能力：优先调用 DSH 自带的 `desktopFiles` 服务。
 *
 * DSH 自己的「在文件夹显示 / 用 Visual Studio Code 打开」菜单走的是这套服务
 * （`@deepseek-ai/dsh-api-workspace-files` → `@deepseek-ai/dsh-native-command`），
 * 路径校验、Explorer 的 file URI 转义、退出码 1 视为交接等细节都由它处理。这里直接复用，
 * 只有服务不存在（宿主没装该插件、或远程 Host 场景）时才退回本插件自己的实现。
 */

import { revealPath } from './external.js'

/**
 * 取官方桌面文件服务。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @returns {object | null} 服务实例，不可用时为 null。
 */
function desktopService(ctx) {
  let candidate
  try {
    candidate = ctx?.get?.('desktopFiles')
  } catch {
    return null
  }
  if (candidate === null || typeof candidate !== 'object') return null
  return typeof candidate.open === 'function' ? candidate : null
}

/**
 * 建一个桌面打开桥。
 * @param {import('@deepseek-ai/cordis').Context} ctx Host 上下文。
 * @returns {{ available: Function, reveal: Function, applications: Function, open: Function }} 桥接方法。
 */
export function createDesktopBridge(ctx) {
  /**
   * 官方桌面文件服务是否可用。
   * @returns {boolean} 可用为 true。
   */
  function available() {
    const service = desktopService(ctx)
    if (service === null) return false
    try {
      return service.canOpen() !== false
    } catch {
      return false
    }
  }

  /**
   * 在系统文件管理器中定位文件。
   * @param {string} absolutePath 文件绝对路径。
   * @returns {Promise<{ ok: boolean, via: string, reason?: string }>} 结果。
   */
  async function reveal(absolutePath) {
    const service = desktopService(ctx)
    if (service !== null) {
      try {
        const result = await service.open({ path: absolutePath, action: 'reveal' })
        if (result?.opened !== false) return { ok: true, via: 'desktop' }
      } catch {
        // 落到本地实现，并在失败时把原因报给前端。
      }
    }
    return revealPath(absolutePath)
  }

  /**
   * 查询该文件在系统里的「打开方式」列表（含图标）。
   * @param {string} absolutePath 文件绝对路径。
   * @returns {Promise<Array<{ id: string, name: string, default: boolean, icon: string | null }>>} 应用列表。
   */
  async function applications(absolutePath) {
    const service = desktopService(ctx)
    if (service === null) return []
    try {
      const list = await service.applications({ path: absolutePath })
      if (!Array.isArray(list)) return []
      return list
        .filter(app => app !== null && typeof app === 'object' && typeof app.id === 'string' && typeof app.name === 'string')
        .map(app => ({
          id: app.id,
          name: app.name,
          default: app.default === true,
          icon: typeof app.icon === 'string' && app.icon !== '' ? app.icon : null,
        }))
    } catch {
      return []
    }
  }

  /**
   * 用指定的系统应用打开文件；不传 id 时走系统默认程序。
   * @param {string} absolutePath 文件绝对路径。
   * @param {string} [application] 官方应用 id。
   * @returns {Promise<{ used: string, executable: string | null }>} 实际使用的方式。
   */
  async function open(absolutePath, application) {
    const service = desktopService(ctx)
    if (service === null) {
      const error = new Error('当前宿主没有提供桌面打开服务')
      error.code = 'desktop-unavailable'
      throw error
    }
    const request = application === undefined ? { path: absolutePath } : { path: absolutePath, application }
    try {
      const result = await service.open(request)
      if (result?.opened === false) throw new Error('系统拒绝了打开请求')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const failure = new Error(`系统无法打开该文件：${message}`)
      failure.code = 'desktop-open-failed'
      throw failure
    }
    return { used: application === undefined ? 'desktop' : 'application', executable: null }
  }

  return { available, reveal, applications, open }
}
