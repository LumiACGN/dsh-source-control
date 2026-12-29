/**
 * 插件自己的偏好（持久化在 profile 的 plugin-data 目录）。
 *
 * 目前只有拉取策略：`rebase`（默认，线性历史）或 `merge`（保留合并提交）。
 */

import fs from 'node:fs/promises'
import path from 'node:path'

import { pluginDataPath } from './directories.js'

/** 支持的拉取策略。 */
const PULL_STRATEGIES = ['rebase', 'merge']

/** 持久化结构版本。 */
const STORE_VERSION = 1

/**
 * 归一化一个策略值。
 * @param {unknown} value 原始值。
 * @param {'rebase' | 'merge'} fallback 回退策略。
 * @returns {'rebase' | 'merge'} 合法策略。
 */
function normalizeStrategy(value, fallback = 'rebase') {
  return value === 'merge' ? 'merge' : (value === 'rebase' ? 'rebase' : fallback)
}

/**
 * 创建偏好存储。
 * @param {{ pullStrategy?: 'rebase' | 'merge' }} config 插件配置。
 * @returns {object} 偏好存储。
 */
export function createPreferences(config = {}) {
  const fallback = normalizeStrategy(config.pullStrategy, 'rebase')
  let state = null
  let loading = null

  /** @returns {string} 文件路径。 */
  function storePath() {
    return pluginDataPath('settings.json')
  }

  /** 读取文件内容。 */
  async function load() {
    if (state !== null) return state
    if (loading !== null) {
      await loading
      return state ?? { pullStrategy: fallback }
    }
    loading = (async () => {
      try {
        const text = await fs.readFile(storePath(), 'utf8')
        const parsed = JSON.parse(text)
        state = parsed?.version === STORE_VERSION
          ? { pullStrategy: normalizeStrategy(parsed.pullStrategy, fallback) }
          : { pullStrategy: fallback }
      } catch {
        state = { pullStrategy: fallback }
      } finally {
        loading = null
      }
    })()
    await loading
    return state ?? { pullStrategy: fallback }
  }

  /**
   * 当前拉取策略。
   * @returns {Promise<'rebase' | 'merge'>} 策略。
   */
  async function getPullStrategy() {
    const current = await load()
    return normalizeStrategy(current.pullStrategy, fallback)
  }

  /**
   * 保存拉取策略。
   * @param {unknown} value 策略值。
   * @returns {Promise<'rebase' | 'merge'>} 保存后的策略。
   */
  async function setPullStrategy(value) {
    if (!PULL_STRATEGIES.includes(/** @type {string} */ (value))) {
      throw new Error(`不支持的拉取策略：${String(value)}`)
    }
    await load()
    state = { ...state, pullStrategy: /** @type {'rebase' | 'merge'} */ (value) }
    try {
      const file = storePath()
      await fs.mkdir(path.dirname(file), { recursive: true })
      await fs.writeFile(file, JSON.stringify({ version: STORE_VERSION, pullStrategy: state.pullStrategy }, null, 2), 'utf8')
    } catch {
      // 写入失败时本次运行仍按新策略执行。
    }
    return state.pullStrategy
  }

  return { getPullStrategy, setPullStrategy, storePath }
}
